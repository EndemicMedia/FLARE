/**
 * Query multiple models in parallel with error recovery.
 */
import type { FlareContext } from '../config/context.js';
import { FlareApiError } from '../relay/errors.js';
import { abortReason } from '../relay/request.js';
import { executeModelQuery } from './executeQuery.js';

export interface ModelQueryResult {
  model: string;
  response?: string;
  error?: string;
  /** Set when the failure was a FlareApiError. */
  errorCode?: string;
  status?: number;
  retryAfterMs?: number;
  success: boolean;
}

/** Rejects only when the context's signal is aborted. */
export async function queryMultipleModels(
  models: string[],
  prompt: string,
  temperature: number,
  context: FlareContext
): Promise<ModelQueryResult[]> {
  const results = await Promise.allSettled(
    models.map((model) => executeModelQuery({ modelName: model, temp: temperature, prompt }, context))
  );
  if (context.signal?.aborted) throw abortReason(context.signal);

  return results.map((result, i): ModelQueryResult => {
    if (result.status === 'fulfilled') {
      return { model: models[i], response: result.value, success: true };
    }
    const reason: unknown = result.reason;
    return {
      model: models[i],
      error: reason instanceof Error ? reason.message : String(reason),
      ...(reason instanceof FlareApiError
        ? { errorCode: reason.code, status: reason.status, retryAfterMs: reason.retryAfterMs }
        : {}),
      success: false,
    };
  });
}
