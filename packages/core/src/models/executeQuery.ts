/**
 * Execute a single model query through the relay.
 * Uses the injected HttpClient and provider from FlareContext.
 */
import type { FlareContext } from '../config/context.js';
import { modelDefaults, errorMessages } from '../config/defaults.js';
import { chat, type ChatResult } from '../relay/chat.js';
import { FlareApiError } from '../relay/errors.js';

export interface ModelQueryOptions {
  modelName?: string;
  temp?: number;
  prompt: string;
  maxTokens?: number;
}

export async function executeModelQuery(
  opts: ModelQueryOptions,
  context: FlareContext
): Promise<string> {
  return (await queryModel(opts, context)).content;
}

/** Like executeModelQuery, but keeps which model answered and the token usage. */
export async function queryModel(
  opts: ModelQueryOptions,
  context: FlareContext
): Promise<ChatResult> {
  const { prompt } = opts;

  if (!prompt || typeof prompt !== 'string' || prompt.trim() === '') {
    throw new Error(errorMessages.emptyPrompt);
  }

  const model = opts.modelName || context.provider.defaultModel;
  try {
    return await chat(
      context.httpClient,
      context.provider,
      {
        model,
        messages: [{ role: 'user', content: prompt.trim() }],
        temperature: opts.temp ?? modelDefaults.temperature,
        maxTokens: opts.maxTokens,
      },
      { signal: context.signal }
    );
  } catch (error: unknown) {
    if (error instanceof FlareApiError) {
      const tries = error.attempts > 1 ? ` after ${error.attempts} attempts` : '';
      error.message = `Failed to query model ${model}${tries}: ${error.message} (${error.code})`;
    }
    throw error;
  }
}
