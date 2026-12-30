/**
 * POST /v1/chat/completions, plain and streamed.
 */
import type { HttpClient } from '../transport/types.js';
import type { ProviderConfig } from './provider.js';
import { FlareApiError } from './errors.js';
import { abortReason, relayRequest } from './request.js';
import { resolveModelId } from './models.js';
import { apiConfig } from '../config/defaults.js';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | Array<Record<string, unknown>>;
}

export interface ChatRequest {
  model?: string;
  messages: ChatMessage[];
  temperature?: number;
  /** Not sent unless given. Reasoning models need several hundred. */
  maxTokens?: number;
}

export interface Usage {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
}

export interface ChatResult {
  /** Trimmed, never empty. */
  content: string;
  /** The model that answered (X-Broker-Model, else the body's `model`). */
  model: string;
  finishReason: string | null;
  usage?: Usage;
}

export interface ChatOptions {
  signal?: AbortSignal;
}

interface Choice {
  message?: { content?: unknown };
  delta?: { content?: unknown };
  finish_reason?: string | null;
}

interface ChatBody {
  model?: string;
  choices?: Choice[];
  usage?: Usage | null;
  error?: { code?: string; type?: string; message?: string };
}

function textOf(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map((part) => (typeof part?.text === 'string' ? part.text : '')).join('');
}

function emptyAnswer(model: string, finishReason: string | null): FlareApiError {
  const hint = finishReason === 'length' ? ', raise max tokens' : '';
  return new FlareApiError({
    status: 200,
    code: 'empty_response',
    model,
    message: `Empty answer (finish_reason: ${finishReason ?? 'unknown'})${hint}`,
  });
}

function requestBody(provider: ProviderConfig, request: ChatRequest) {
  const model = resolveModelId(request.model, provider.defaultModel);
  return {
    model,
    messages: request.messages,
    ...(request.temperature != null ? { temperature: request.temperature } : {}),
    ...(request.maxTokens != null ? { max_tokens: request.maxTokens } : {}),
  };
}

export async function chat(
  httpClient: HttpClient,
  provider: ProviderConfig,
  request: ChatRequest,
  options: ChatOptions = {}
): Promise<ChatResult> {
  const body = requestBody(provider, request);
  const response = await relayRequest(httpClient, provider, {
    method: 'POST',
    path: apiConfig.relay.chatEndpoint,
    body,
    model: body.model,
    timeout: apiConfig.relay.timeout,
    signal: options.signal,
  });

  const data = response.data as ChatBody | null;
  const choice = data?.choices?.[0];
  if (!choice?.message) {
    throw new FlareApiError({
      status: response.status,
      code: 'invalid_response',
      model: body.model,
      message: 'Received invalid response from API',
    });
  }
  const content = textOf(choice.message.content).trim();
  const finishReason = choice.finish_reason ?? null;
  if (!content) throw emptyAnswer(body.model, finishReason);

  return {
    content,
    model: response.headers?.['x-broker-model'] || data?.model || body.model,
    finishReason,
    ...(data?.usage ? { usage: data.usage } : {}),
  };
}

/** Yield the `data:` payloads of a server-sent event stream. */
async function* sseData(stream: ReadableStream<Uint8Array>, signal?: AbortSignal): AsyncGenerator<string> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      if (signal?.aborted) throw abortReason(signal);
      const { done, value } = await reader.read();
      buffer += done ? decoder.decode() + '\n' : decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (line.startsWith('data:')) yield line.slice(5).trim();
      }
      if (done) return;
    }
  } finally {
    reader.cancel().catch(() => {});
  }
}

export async function chatStream(
  httpClient: HttpClient,
  provider: ProviderConfig,
  request: ChatRequest,
  onDelta: (text: string) => void,
  options: ChatOptions = {}
): Promise<ChatResult> {
  const base = requestBody(provider, request);
  const response = await relayRequest(httpClient, provider, {
    method: 'POST',
    path: apiConfig.relay.chatEndpoint,
    body: { ...base, stream: true, stream_options: { include_usage: true } },
    model: base.model,
    timeout: apiConfig.relay.timeout,
    signal: options.signal,
    responseType: 'stream',
  });
  const fail = (code: string, message: string, type?: string) =>
    new FlareApiError({ status: response.status, code, message, type, model: base.model });
  if (!response.data) throw fail('invalid_response', 'Received invalid response from API');

  let content = '';
  let model = response.headers?.['x-broker-model'] || '';
  let finishReason: string | null = null;
  let usage: Usage | undefined;
  let done = false;

  for await (const payload of sseData(response.data as ReadableStream<Uint8Array>, options.signal)) {
    if (payload === '[DONE]') {
      done = true;
      break;
    }
    if (!payload) continue;
    let chunk: ChatBody;
    try {
      chunk = JSON.parse(payload) as ChatBody;
    } catch {
      throw fail('invalid_response', 'Received invalid stream data from API');
    }
    if (chunk.error) {
      throw fail(chunk.error.code ?? 'stream_error', chunk.error.message ?? 'Stream failed', chunk.error.type);
    }
    model ||= chunk.model ?? '';
    if (chunk.usage) usage = chunk.usage;
    const choice = chunk.choices?.[0];
    if (choice?.finish_reason) finishReason = choice.finish_reason;
    const delta = textOf(choice?.delta?.content);
    if (delta) {
      content += delta;
      onDelta(delta);
    }
  }

  if (options.signal?.aborted) throw abortReason(options.signal);
  if (!done) throw fail('stream_interrupted', 'The stream ended before the answer was complete');
  if (!content.trim()) throw emptyAnswer(base.model, finishReason);
  return { content: content.trim(), model: model || base.model, finishReason, ...(usage ? { usage } : {}) };
}
