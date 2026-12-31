/**
 * Query multiple models in parallel with error recovery.
 */
import type { FlareContext } from '../config/context.js';
import { FlareApiError } from '../relay/errors.js';
import { abortReason, type RetryNotice } from '../relay/request.js';
import type { Usage } from '../relay/chat.js';
import type { Limiter } from '../core/limiter.js';
import { queryModel } from './executeQuery.js';
import { resolveModelId } from '../relay/models.js';
import type { AnswerCache, CachedAnswer } from '../core/cache.js';
import { stragglerDefaults } from '../config/defaults.js';
import type { Attempt, Delta, RecoveredResult, RecoveryNotice } from './recover.js';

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
  /** What a model that was not waited for had written so far. Never used as an answer. */
  partial?: string;
  /** Every ask, when the first one was not enough. */
  recovery?: Attempt[];
  /** The other model asked in place of `model`, which wrote the answer. */
  substitute?: string;
  /** Taken from the cache: no call was made. */
  cached?: boolean;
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
  /**
   * Once `quorum` models have answered, wait `graceMs` more and drop the rest.
   * Without `graceMs` the wait follows `stragglerDefaults`.
   */
  stragglers?: { quorum: number; graceMs?: number };
  /** Text of an answer as it arrives. */
  onDelta?(index: number, delta: Delta): void;
  /**
   * Asked after each answer; a reason means the rest cannot change the outcome,
   * so they are cancelled at once, with `errorCode: 'not_needed'`.
   */
  decided?(answers: ModelQueryResult[]): string | undefined;
  cache?: AnswerCache;
  /** Keeps answers apart in the cache: those of `first:` are not those of the listed models. */
  cacheScope?: string;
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

function success(model: string, answer: RecoveredResult): ModelQueryResult {
  const { content, model: answeredBy, usage, finishReason, recovery, substitute } = answer;
  return {
    model,
    response: content,
    answeredBy,
    ...(usage ? { usage } : {}),
    ...(finishReason ? { finishReason } : {}),
    success: true,
    ...(recovery ? { recovery } : {}),
    ...(substitute ? { substitute } : {}),
  };
}

/** The result of a model that was not waited for. */
function dropped(model: string, message: string, asks: Attempt[], errorCode = 'dropped'): ModelQueryResult {
  for (const ask of asks) if (!ask.ok) ask.errorCode ??= 'cancelled';
  return {
    model,
    error: message,
    errorCode,
    success: false,
    ...(asks.length > 1 ? { recovery: asks } : {}),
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
  const { system, maxTokens, limiter = context.limiter, onStart, onEnd, onRetry, onRecovery, stragglers } = options;
  const { onDelta, decided, cache, cacheScope } = options;
  const answers: ModelQueryResult[] = [];
  let droppedCode = 'dropped';
  /** Same model and settings, same question; a repeated id is another sample. */
  const key = (index: number) =>
    JSON.stringify([
      context.provider.baseUrl,
      resolveModelId(models[index], context.provider.defaultModel),
      system ?? null,
      prompt,
      temperature,
      maxTokens ?? null,
      models.slice(0, index).filter((m) => m === models[index]).length,
      ...(cacheScope ? [cacheScope] : []),
    ]);
  const stopRest = (because: string, code: string) => {
    droppedBecause = because;
    droppedCode = code;
    controllers.forEach((c, i) => {
      if (!ended[i]) c.abort(new DOMException(because, 'AbortError'));
    });
  };
  const startedAt = Date.now();
  const controllers = models.map(() => new AbortController());
  const ended = models.map(() => false);
  let answered = 0;
  let failed = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let droppedBecause = '';

  const stopAll = () => controllers.forEach((c) => c.abort(abortReason(context.signal!)));
  if (context.signal?.aborted) stopAll();
  else context.signal?.addEventListener('abort', stopAll, { once: true });

  const enough = () => {
    // A failed model is not waited for either, so it counts; one answer is needed to go on with.
    if (!stragglers || timer !== undefined || answered < 1 || answered + failed < stragglers.quorum) return;
    if (ended.every(Boolean)) return;
    const taken = (Date.now() - startedAt) * stragglerDefaults.graceRatio;
    const graceMs =
      stragglers.graceMs ?? Math.min(stragglerDefaults.maxGraceMs, Math.max(stragglerDefaults.minGraceMs, taken));
    timer = setTimeout(() => {
      const passed = graceMs < 1000 ? `${Math.round(graceMs)} ms` : `${Math.round(graceMs / 1000)} s`;
      const why =
        `Not waited for: ${answered} of ${models.length} models had answered` +
        `${failed ? `, ${failed} had failed` : ''} and ${passed} more had passed`;
      stopRest(why, 'dropped');
    }, graceMs);
  };

  const end = (index: number, result: ModelQueryResult) => {
    ended[index] = true;
    if (result.success) {
      answered++;
      answers.push(result);
    } else failed++;
    onEnd?.(index, result);
    const why = result.success && !ended.every(Boolean) ? decided?.(answers) : undefined;
    if (why) stopRest(why, 'not_needed');
    else enough();
    return result;
  };

  const ask = async (modelName: string, index: number) => {
    const { signal } = controllers[index];
    const log: Attempt[] = [];
    /** Text so far, by HTTP answer. */
    const streams = new Map<string, string>();
    let result: ModelQueryResult;
    let stop: (() => void) | undefined;
    try {
      signal.throwIfAborted();
      onStart?.(index);
      const request = {
        modelName,
        temp: temperature,
        prompt,
        system,
        maxTokens,
        log,
        ...(onRetry ? { onRetry: (retry: RetryNotice) => onRetry(index, retry) } : {}),
        ...(onRecovery ? { onRecovery: (notice: RecoveryNotice) => onRecovery(index, notice) } : {}),
        onDelta: (delta: Delta) => {
          streams.set(delta.stream, (streams.get(delta.stream) ?? '') + delta.text);
          onDelta?.(index, delta);
        },
      };
      // Not waited for, even by a transport that ignores the signal.
      const stopped = new Promise<never>((_, reject) => {
        stop = () => reject(abortReason(signal));
        signal.addEventListener('abort', stop, { once: true });
      });
      result = success(modelName, await Promise.race([queryModel(request, { ...context, signal }), stopped]));
    } catch (error) {
      result = signal.aborted && !context.signal?.aborted ? dropped(modelName, droppedBecause, log, droppedCode) : failure(modelName, error);
      const partial = [...streams.values()].reduce((a, b) => (b.length > a.length ? b : a), '').trim();
      if (result.errorCode === 'dropped' && partial) result.partial = partial;
    } finally {
      if (stop) signal.removeEventListener('abort', stop);
    }
    const { response, answeredBy, finishReason, substitute } = result;
    // Only what the model itself said, and all of it.
    if (cache && response !== undefined && !substitute && finishReason !== 'length') {
      try {
        await cache.set(key(index), { response, ...(answeredBy ? { answeredBy } : {}) });
      } catch {
        // A cache must not break the run.
      }
    }
    return end(index, result);
  };

  const run = (model: string, index: number) =>
    limiter
      ? limiter.run(() => ask(model, index), controllers[index].signal).catch((error: unknown) => {
          // Dropped while still waiting for a place.
          if (!controllers[index].signal.aborted || context.signal?.aborted) throw error;
          return end(index, dropped(model, droppedBecause, [], droppedCode));
        })
      : ask(model, index);

  const lookUp = async (model: string, index: number) => {
    let hit: CachedAnswer | undefined;
    try {
      hit = await cache!.get(key(index));
    } catch {
      // Ask instead.
    }
    if (!hit || context.signal?.aborted) return run(model, index);
    return end(index, { model, ...hit, success: true, cached: true });
  };

  const settled = await Promise.allSettled(models.map(cache ? lookUp : run));
  clearTimeout(timer);
  context.signal?.removeEventListener('abort', stopAll);
  if (context.signal?.aborted) throw abortReason(context.signal);

  return settled.map((result, i) =>
    result.status === 'fulfilled' ? result.value : failure(models[i], result.reason)
  );
}
