/**
 * Query multiple models in parallel with error recovery.
 */
import type { FlareContext } from '../config/context.js';
import { FlareApiError } from '../relay/errors.js';
import { abortReason, type RetryNotice } from '../relay/request.js';
import type { Usage } from '../relay/chat.js';
import type { Limiter } from '../core/limiter.js';
import { queryModel } from './executeQuery.js';
import type { Attempt, RecoveredResult, RecoveryNotice } from './recover.js';

export interface ModelQueryResult {
  model: string;
  response?: string;
  /** The model that answered, which differs from `model` for `auto` and the like. */
  answeredBy?: string;
  /** As the relay reported it. */
  usage?: Usage;
  /** `length` means the answer was cut off. */
  finishReason?: string;
  error?: string;
  /** Set when the failure was a FlareApiError. */
  errorCode?: string;
  status?: number;
  retryAfterMs?: number;
  success: boolean;
  /** Every ask, when the first one was not enough. */
  recovery?: Attempt[];
}

export interface QueryMultipleOptions {
  system?: string;
  maxTokens?: number;
  /** Defaults to the context's; without one all models are asked at once. */
  limiter?: Limiter;
  /** Called when the request for a model starts. */
  onStart?(index: number): void;
  onEnd?(index: number, result: ModelQueryResult): void;
  /** The request for a model failed for now and will be sent again. */
  onRetry?(index: number, retry: RetryNotice): void;
  /** An answer was not usable and the call is made again. */
  onRecovery?(index: number, notice: RecoveryNotice): void;
}

function failure(model: string, reason: unknown): ModelQueryResult {
  return {
    model,
    error: reason instanceof Error ? reason.message : String(reason),
    ...(reason instanceof FlareApiError
      ? {
          errorCode: reason.code,
          status: reason.status,
          retryAfterMs: reason.retryAfterMs,
          ...(reason.recovery ? { recovery: reason.recovery } : {}),
        }
      : {}),
    success: false,
  };
}

function success(model: string, { content, model: answeredBy, usage, finishReason, recovery }: RecoveredResult): ModelQueryResult {
  return {
    model,
    response: content,
    answeredBy,
    ...(usage ? { usage } : {}),
    ...(finishReason ? { finishReason } : {}),
    success: true,
    ...(recovery ? { recovery } : {}),
  };
}

/** Results are in the order of `models`. Rejects only when the context's signal is aborted. */
export async function queryMultipleModels(
  models: string[],
  prompt: string,
  temperature: number,
  context: FlareContext,
  options: QueryMultipleOptions = {}
): Promise<ModelQueryResult[]> {
  const { system, maxTokens, limiter = context.limiter, onStart, onEnd, onRetry, onRecovery } = options;

  const ask = async (modelName: string, index: number) => {
    onStart?.(index);
    let result: ModelQueryResult;
    try {
      const request = {
        modelName,
        temp: temperature,
        prompt,
        system,
        maxTokens,
        ...(onRetry ? { onRetry: (retry: RetryNotice) => onRetry(index, retry) } : {}),
        ...(onRecovery ? { onRecovery: (notice: RecoveryNotice) => onRecovery(index, notice) } : {}),
      };
      result = success(modelName, await queryModel(request, context));
    } catch (error) {
      result = failure(modelName, error);
    }
    onEnd?.(index, result);
    return result;
  };

  const settled = await Promise.allSettled(
    models.map((model, index) =>
      limiter ? limiter.run(() => ask(model, index), context.signal) : ask(model, index)
    )
  );
  if (context.signal?.aborted) throw abortReason(context.signal);

  return settled.map((result, i) =>
    result.status === 'fulfilled' ? result.value : failure(models[i], result.reason)
  );
}
