/**
 * Query multiple models in parallel with error recovery.
 */
import type { FlareContext } from '../config/context.js';
import { FlareApiError } from '../relay/errors.js';
import { abortReason } from '../relay/request.js';
import type { Usage } from '../relay/chat.js';
import { queryModel } from './executeQuery.js';

export interface ModelQueryResult {
  model: string;
  response?: string;
  /** The model that answered, which differs from `model` for `auto` and the like. */
  answeredBy?: string;
  /** As the relay reported it. */
  usage?: Usage;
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
    models.map((model) => queryModel({ modelName: model, temp: temperature, prompt }, context))
  );
  if (context.signal?.aborted) throw abortReason(context.signal);

  return results.map((result, i): ModelQueryResult => {
    if (result.status === 'fulfilled') {
      const { content, model: answeredBy, usage } = result.value;
      return { model: models[i], response: content, answeredBy, ...(usage ? { usage } : {}), success: true };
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
