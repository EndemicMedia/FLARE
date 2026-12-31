/**
 * One call that does not give up at the first empty, cut-off or failed answer:
 * the same model is asked again with more room, then other models.
 */
import type { FlareContext } from '../config/context.js';
import { apiConfig, recoveryDefaults } from '../config/defaults.js';
import { chatToEnd, type ChatRequest, type ChatResult, type Usage } from '../relay/chat.js';
import { FlareApiError } from '../relay/errors.js';
import { resolveModelId } from '../relay/models.js';
import { abortReason, sleep, type RetryNotice } from '../relay/request.js';

/** One ask of a call. */
export interface Attempt {
  /** The model asked. */
  model: string;
  answeredBy?: string;
  ok: boolean;
  /** Why it was not enough: an error code, or `truncated`. */
  errorCode?: string;
  maxTokens?: number;
  usage?: Usage;
}

/** Recovery is about to ask again. */
export interface RecoveryNotice {
  /** The model that will be asked. */
  next: string;
  /** Why: an error code, or `truncated`. */
  code: string;
  /** The ask that was not enough, from 1. */
  attempt: number;
}

export interface RecoveryPolicy {
  maxAttempts?: number;
  fallbackModels?: readonly string[];
  /** No ask after the first starts, or goes on, this long after the run began. */
  maxDurationMs?: number;
}

/** A shared number of extra relay calls; `take` uses one up, or says there is none. */
export interface CallAllowance {
  take(): boolean;
}

export function createAllowance(calls: number): CallAllowance {
  let left = calls;
  return { take: () => left >= 1 && (left--, true) };
}

/** `maxAttempts` as a whole number of at least 1. */
export function attemptsAllowed(context: FlareContext): number {
  const set = context.recovery?.maxAttempts;
  return set === undefined || Number.isNaN(set) ? recoveryDefaults.maxAttempts : Math.max(1, Math.floor(set));
}

/** When recovery that begins now, or began with the run, has to be over. */
export function recoveryDeadline(context: FlareContext): number {
  const set = context.recovery?.maxDurationMs;
  const duration = set === undefined || Number.isNaN(set) ? recoveryDefaults.maxDurationMs : Math.max(0, set);
  return context.recoveryRun?.until ?? Date.now() + duration;
}

/** A signal that also aborts, with a `timeout`, at `until`. */
function until(deadline: number, signal?: AbortSignal) {
  const controller = new AbortController();
  const stop = () => controller.abort(abortReason(signal!));
  if (signal?.aborted) stop();
  else signal?.addEventListener('abort', stop, { once: true });
  // setTimeout cannot wait longer than this.
  const delay = Math.min(deadline - Date.now(), 2 ** 31 - 1);
  const timer = setTimeout(
    () => controller.abort(new FlareApiError({ code: 'timeout', message: 'The time for recovery ran out' })),
    delay
  );
  return {
    signal: controller.signal,
    clear() {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
    },
  };
}

/** A chat result; `recovery` is there when the first ask was not enough. */
export interface RecoveredResult extends ChatResult {
  recovery?: Attempt[];
}

/** Failures that another try, or another model, can cure. */
const RECOVERABLE = new Set([
  'empty_response',
  'timeout',
  'stream_interrupted',
  'stream_error',
  'network_error',
  'invalid_response',
  'no_eligible_driver',
  'capacity_unavailable',
  'node_busy',
  'upstream_5xx',
  'broker_restarting',
]);

/** The key or the request was refused, although the status is a 5xx. */
const REFUSED = new Set(['upstream_auth_failed', 'upstream_4xx']);

function recoverable(error: FlareApiError): boolean {
  if (REFUSED.has(error.code) || error.status === 401 || error.status === 429) return false;
  return RECOVERABLE.has(error.code) || error.status >= 500;
}

/** The relay or a provider is in trouble: asking again at once would meet the same. */
const unavailable = (error: FlareApiError) =>
  error.code === 'network_error' || error.code === 'broker_restarting' || (error.status >= 502 && error.status <= 503);

/** Some models refuse `temperature` outright; they are asked without it. */
const refusesTemperature = (error: FlareApiError) => error.status === 400 && /temperature/i.test(error.message);

/**
 * Refusals that hold for every model. Any other failure of a later ask (a larger
 * cap that is too large, a model the key may not use) only rules out that ask.
 */
export function endsRecovery(error: FlareApiError): boolean {
  return error.status === 401 || error.status === 429 || ['origin_not_allowed', 'project_paused'].includes(error.code);
}

export async function chatWithRecovery(
  context: FlareContext,
  request: ChatRequest & { model: string },
  options: {
    onRetry?: (retry: RetryNotice) => void;
    onRecovery?: (notice: RecoveryNotice) => void;
    /** A cut-off answer this accepts is all that is needed. */
    accept?: (content: string) => boolean;
    /** The call as a whole is an extra one: its first ask is treated like a later one. */
    extra?: boolean;
  } = {}
): Promise<RecoveredResult> {
  const { signal } = context;
  const maxAttempts = attemptsAllowed(context);
  const fallbacks = context.recovery?.fallbackModels ?? recoveryDefaults.fallbackModels;
  const deadline = recoveryDeadline(context);
  const [roomy, roomiest] = recoveryDefaults.maxTokens;
  /** The next larger `max_tokens`, or undefined when there is none. */
  const larger = (cap: number | undefined) =>
    cap === undefined || cap < roomy ? roomy : cap < roomiest ? roomiest : undefined;

  const original = request.model;
  const others = fallbacks.filter((m) => m !== resolveModelId(original, context.provider.defaultModel));
  const attempts: Attempt[] = [];
  let longest: ChatResult | undefined;
  let failure: FlareApiError | undefined;
  let last: FlareApiError | undefined;
  let model = original;
  let maxTokens = request.maxTokens;
  let askedAgain = false;
  let outages = 0;
  let temperature = request.temperature;

  while (attempts.length < maxAttempts) {
    if (signal?.aborted) throw abortReason(signal);
    const first = attempts.length === 0;
    // Every further ask needs time left and, within a run, a call left.
    if (!first && (Date.now() >= deadline || context.recoveryRun?.allowance.take() === false)) break;
    const later = !first || !!options.extra;
    if (!first) {
      try {
        const last = attempts[attempts.length - 1];
        options.onRecovery?.({ next: model, code: last.errorCode!, attempt: attempts.length });
      } catch {
        // A listener must not break the request.
      }
    }
    const provider = later
      ? { ...context.provider, retry: { ...context.provider.retry, attempts: Math.min(2, context.provider.retry.attempts) } }
      : context.provider;
    const attempt: Attempt = { model, ok: false, ...(maxTokens === undefined ? {} : { maxTokens }) };
    const bound = later ? until(deadline, signal) : undefined;
    let pauseMs = 0;
    try {
      const answer = await chatToEnd(
        context.httpClient,
        provider,
        { ...request, model, maxTokens, temperature },
        {
          signal: bound ? bound.signal : signal,
          onRetry: options.onRetry,
          timeoutMs: later ? recoveryDefaults.timeoutMs : apiConfig.relay.timeout,
          // Recovery itself asks again after a broken stream.
          ...(later ? { streamAttempts: 1 } : {}),
        }
      );
      attempts.push(attempt);
      attempt.answeredBy = answer.model;
      if (answer.usage) attempt.usage = answer.usage;
      attempt.ok = true;
      if (answer.finishReason !== 'length' || options.accept?.(answer.content)) return report(answer, attempts);
      // Cut off: ask the same model for the whole of it, and keep the longest.
      attempt.errorCode = 'truncated';
      if (!longest || answer.content.length > longest.content.length) longest = answer;
      const cap = larger(maxTokens);
      if (cap === undefined) break;
      maxTokens = cap;
    } catch (error: unknown) {
      if (signal?.aborted) throw abortReason(signal);
      if (!(error instanceof FlareApiError)) throw error;
      // Until an ask got as far as an answer, the request itself is in doubt.
      const unproven = !failure && !longest;
      attempts.push(attempt);
      attempt.errorCode = error.code;
      if (error.usage) attempt.usage = error.usage;
      last = error;
      if (temperature !== undefined && refusesTemperature(error)) {
        temperature = undefined;
        continue;
      }
      if (unproven ? !recoverable(error) : endsRecovery(error)) {
        if (longest) break;
        throw exhausted(error, attempts);
      }
      failure ??= error;
      // A complete answer is what is missing; a larger cap has not produced one.
      if (longest) break;
      if (unavailable(error)) {
        const { baseDelayMs, maxDelayMs } = context.provider.retry;
        pauseMs = Math.min(error.retryAfterMs ?? baseDelayMs * 2 ** ++outages, maxDelayMs);
      }
      if (model === original && !askedAgain) {
        askedAgain = true;
        maxTokens = larger(maxTokens) ?? maxTokens;
      } else {
        const next = others.shift();
        if (next === undefined) break;
        model = next;
        temperature = request.temperature;
        maxTokens = Math.max(roomy, request.maxTokens ?? 0);
      }
    } finally {
      bound?.clear();
    }
    if (pauseMs && attempts.length < maxAttempts) await sleep(Math.min(pauseMs, Math.max(0, deadline - Date.now())), signal);
  }

  if (longest) return report(longest, attempts);
  throw exhausted(failure ?? last!, attempts);
}

function report(answer: ChatResult, attempts: Attempt[]): RecoveredResult {
  return attempts.length > 1 ? { ...answer, recovery: attempts } : answer;
}

function exhausted(error: FlareApiError, attempts: Attempt[]): FlareApiError {
  if (attempts.length > 1) {
    error.recovery = attempts;
    const tried = [...new Set(attempts.slice(1).map((a) => a.model))];
    error.message += `; ${attempts.length} asks, also tried ${tried.join(', ')}`;
  }
  return error;
}

/** Tokens of several asks together. */
export function sumUsage(usages: Array<Usage | undefined>): Usage | undefined {
  const known = usages.filter((u): u is Usage => !!u);
  if (known.length === 0) return undefined;
  const total = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };
  for (const u of known) {
    total.prompt_tokens += u.prompt_tokens ?? 0;
    total.completion_tokens += u.completion_tokens ?? 0;
    total.total_tokens += u.total_tokens ?? (u.prompt_tokens ?? 0) + (u.completion_tokens ?? 0);
  }
  return total;
}
