/**
 * POST /v1/chat/completions, plain and streamed.
 *
 * The relay's gateway ends a request that has sent nothing for about 30 seconds,
 * so an answer that may take longer has to be streamed.
 */
import type { HttpClient, HttpResponse } from '../transport/types.js';
import type { ProviderConfig } from './provider.js';
import { FlareApiError } from './errors.js';
import { abortReason, relayRequest, sleep, type RetryNotice } from './request.js';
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
  onRetry?: (retry: RetryNotice) => void;
  /** Silence limit in milliseconds; the default is `apiConfig.relay.timeout`. */
  timeoutMs?: number;
  /** Times `chatToEnd` asks when the stream breaks; the default is the retry policy's. */
  streamAttempts?: number;
  /** The relay accepted the request; the answer may still be on its way. */
  onResponse?: () => void;
  /** Text as it arrives; `broken` counts the streams given up before this one. */
  onDelta?: (text: string, broken: number) => void;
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

function emptyAnswer(model: string, finishReason: string | null, usage?: Usage): FlareApiError {
  const hint = finishReason === 'length' ? ', raise max tokens' : '';
  const error = new FlareApiError({
    status: 200,
    code: 'empty_response',
    model,
    message: `Empty answer (finish_reason: ${finishReason ?? 'unknown'})${hint}`,
  });
  // The tokens were spent all the same.
  if (usage) error.usage = usage;
  return error;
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
    timeout: options.timeoutMs ?? apiConfig.relay.timeout,
    signal: options.signal,
    onRetry: options.onRetry,
  });

  return readCompletion(response, body.model);
}

/** The answer of a completion sent as one JSON body. */
function readCompletion(response: HttpResponse, requested: string): ChatResult {
  const data = response.data as ChatBody | null;
  const choice = data?.choices?.[0];
  if (!choice?.message) {
    throw new FlareApiError({
      status: response.status,
      code: 'invalid_response',
      model: requested,
      message: 'Received invalid response from API',
    });
  }
  const content = textOf(choice.message.content).trim();
  const finishReason = choice.finish_reason ?? null;
  if (!content) throw emptyAnswer(requested, finishReason, data?.usage ?? undefined);

  return {
    content,
    model: response.headers?.['x-broker-model'] || data?.model || requested,
    finishReason,
    ...(data?.usage ? { usage: data.usage } : {}),
  };
}

/** The next chunk, or a `timeout` when the stream has been silent for too long. */
async function readChunk(reader: ReadableStreamDefaultReader<Uint8Array>, timeoutMs: number, signal?: AbortSignal) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  const silence = new Promise<never>((_, reject) => {
    onAbort = () => reject(abortReason(signal!));
    signal?.addEventListener('abort', onAbort, { once: true });
    timer = setTimeout(
      () => reject(new FlareApiError({ status: 200, code: 'timeout', message: 'The stream stopped sending data' })),
      timeoutMs
    );
  });
  try {
    return await Promise.race([reader.read(), silence]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort!);
  }
}

/** Yield the `data:` payloads of a server-sent event stream. */
async function* sseData(
  stream: ReadableStream<Uint8Array>,
  timeoutMs: number,
  signal?: AbortSignal
): AsyncGenerator<string> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      if (signal?.aborted) throw abortReason(signal);
      const { done, value } = await readChunk(reader, timeoutMs, signal).catch((error: unknown) => {
        if (signal?.aborted) throw abortReason(signal);
        if (error instanceof FlareApiError) throw error;
        // The connection broke after the headers had arrived.
        const message = error instanceof Error ? error.message : String(error);
        throw new FlareApiError({ status: 200, code: 'stream_interrupted', message });
      });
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
    timeout: options.timeoutMs ?? apiConfig.relay.timeout,
    signal: options.signal,
    onRetry: options.onRetry,
    responseType: 'stream',
  });
  const fail = (code: string, message: string, type?: string) =>
    new FlareApiError({ status: response.status, code, message, type, model: base.model });
  options.onResponse?.();
  if (!response.data) throw fail('invalid_response', 'Received invalid response from API');
  // Asked to stream, answered in one body: read it as a plain completion.
  if (typeof (response.data as ReadableStream).getReader !== 'function') {
    const answer = readCompletion(response, base.model);
    onDelta(answer.content);
    return answer;
  }

  let content = '';
  let model = response.headers?.['x-broker-model'] || '';
  let finishReason: string | null = null;
  let usage: Usage | undefined;
  let done = false;

  const stream = response.data as ReadableStream<Uint8Array>;
  for await (const payload of sseData(stream, options.timeoutMs ?? apiConfig.relay.timeout, options.signal)) {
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
  if (!content.trim()) throw emptyAnswer(base.model, finishReason, usage);
  return { content: content.trim(), model: model || base.model, finishReason, ...(usage ? { usage } : {}) };
}

/** What can go wrong after a stream has begun and may not go wrong again. */
const BROKEN_STREAM_CODES = new Set(['stream_interrupted', 'upstream_5xx', 'timeout', 'node_busy', 'broker_restarting']);

/**
 * One whole answer, streamed so that it may take longer than the gateway waits
 * for a silent request. A stream that breaks is asked again.
 */
export async function chatToEnd(
  httpClient: HttpClient,
  provider: ProviderConfig,
  request: ChatRequest,
  options: ChatOptions = {}
): Promise<ChatResult> {
  const { attempts, baseDelayMs, maxDelayMs } = provider.retry;
  for (let broken = 0; ; ) {
    // Attempts spent on broken streams count against those of the next request.
    const rest: ProviderConfig = { ...provider, retry: { ...provider.retry, attempts: attempts - broken } };
    const onRetry = options.onRetry;
    try {
      const { onDelta } = options;
      const piece = (text: string) => {
        try {
          if (!options.signal?.aborted) onDelta?.(text, broken);
        } catch {
          // A listener must not break the request.
        }
      };
      return await chatStream(httpClient, rest, request, piece, {
        signal: options.signal,
        onResponse: options.onResponse,
        timeoutMs: options.timeoutMs,
        onRetry: onRetry && ((retry) => onRetry({ ...retry, attempt: retry.attempt + broken })),
      });
    } catch (error: unknown) {
      if (!(error instanceof FlareApiError)) throw error;
      const midStream = error.status === 200 && BROKEN_STREAM_CODES.has(error.code);
      if (!midStream || broken + 1 >= (options.streamAttempts ?? attempts)) {
        error.attempts += broken;
        throw error;
      }
      broken++;
      const delayMs = Math.min(baseDelayMs * 2 ** (broken - 1), maxDelayMs);
      try {
        onRetry?.({ delayMs, code: error.code, status: error.status, attempt: broken });
      } catch {
        // A listener must not break the request.
      }
      await sleep(delayMs, options.signal);
    }
  }
}
