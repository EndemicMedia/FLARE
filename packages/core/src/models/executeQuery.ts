/**
 * Execute a single model query through the relay.
 * Uses the injected HttpClient and provider from FlareContext.
 */
import type { FlareContext } from '../config/context.js';
import { modelDefaults, errorMessages } from '../config/defaults.js';
import { chatWithRecovery, type Attempt, type Delta, type RecoveredResult, type RecoveryNotice } from './recover.js';
import { FlareApiError } from '../relay/errors.js';
import type { RetryNotice } from '../relay/request.js';

export interface ModelQueryOptions {
  modelName?: string;
  temp?: number;
  prompt: string;
  /** Sent as a system message before the prompt. */
  system?: string;
  maxTokens?: number;
  onRetry?: (retry: RetryNotice) => void;
  onRecovery?: (notice: RecoveryNotice) => void;
  /** Text as it arrives. */
  onDelta?: (delta: Delta) => void;
  /** A cut-off answer this accepts is all that is needed. */
  accept?: (content: string) => boolean;
  /** An extra call, such as another judge: it retries less and is bound by the recovery time. */
  extra?: boolean;
  /** Keep time for another ask: the first may use half of what is left. */
  leaveTime?: boolean;
  /** Filled with the asks as they start. */
  log?: Attempt[];
}

export async function executeModelQuery(
  opts: ModelQueryOptions,
  context: FlareContext
): Promise<string> {
  return (await queryModel(opts, context)).content;
}

/**
 * Like executeModelQuery, but keeps which model answered, the token usage and
 * what recovery did.
 */
export async function queryModel(
  opts: ModelQueryOptions,
  context: FlareContext
): Promise<RecoveredResult> {
  const { prompt } = opts;

  if (!prompt || typeof prompt !== 'string' || prompt.trim() === '') {
    throw new Error(errorMessages.emptyPrompt);
  }

  const model = opts.modelName || context.provider.defaultModel;
  try {
    return await chatWithRecovery(
      context,
      {
        model,
        messages: [
          ...(opts.system ? [{ role: 'system' as const, content: opts.system }] : []),
          { role: 'user', content: prompt.trim() },
        ],
        temperature: opts.temp ?? modelDefaults.temperature,
        maxTokens: opts.maxTokens,
      },
      { onRetry: opts.onRetry, onRecovery: opts.onRecovery, onDelta: opts.onDelta, accept: opts.accept, extra: opts.extra, leaveTime: opts.leaveTime, log: opts.log }
    );
  } catch (error: unknown) {
    if (error instanceof FlareApiError) {
      const tries = error.attempts > 1 ? ` after ${error.attempts} attempts` : '';
      error.message = `Failed to query model ${model}${tries}: ${error.message} (${error.code})`;
    }
    throw error;
  }
}
