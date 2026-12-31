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
import type { Limiter } from '../core/limiter.js';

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
  /** No ask starts, or goes on, this long after the run began. */
  maxDurationMs?: number;
  /** Longest one ask may take, the first included, however much it sends. */
  askTimeoutMs?: number;
  /** Time of `maxDurationMs` kept for each operation that calls a model (at most half in all). */
  operationReserveMs?: number;
}

/** What the calls of one run learn from each other. */
export interface RunHealth {
  /** Fallbacks already given to some call, so that the next one gets another. */
  claimed: Set<string>;
  /** Fallbacks that failed. */
  bad: Set<string>;
  /** Models that refused `temperature`. */
  noTemperature: Set<string>;
  /** Per model, settles once the first ask with `temperature` has been accepted or refused. */
  probes: Map<string, Promise<void> | null>;
  /** Listed models of the command: other fallbacks are preferred to these. */
  listed: Set<string>;
  /** Asks in a row, across the run, that found the relay unavailable. */
  outages: number;
}

export function createRunHealth(listed: string[] = []): RunHealth {
  return { claimed: new Set(), bad: new Set(), noTemperature: new Set(), probes: new Map(), listed: new Set(listed), outages: 0 };
}

/** What a run tells each of its calls about recovery. */
export interface RecoveryRun {
  until: number;
  allowance: CallAllowance;
  health: RunHealth;
  limiter?: Limiter;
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

/** A signal that also aborts, with a `timeout`, at `deadline`. */
function until(deadline: number, signal?: AbortSignal) {
  const controller = new AbortController();
  const stop = () => controller.abort(abortReason(signal!));
  const expire = () =>
    controller.abort(new FlareApiError({ code: 'timeout', message: 'The time limit of this ask ran out' }));
  if (signal?.aborted) stop();
  else signal?.addEventListener('abort', stop, { once: true });
  // setTimeout cannot wait longer than this.
  const delay = Math.min(deadline - Date.now(), 2 ** 31 - 1);
  // Out of time already: nothing is sent.
  if (delay <= 0) expire();
  const timer = setTimeout(expire, Math.max(0, delay));
  const clear = () => {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
  };
  return {
    signal: controller.signal,
    clear,
    cancel() {
      clear();
      controller.abort(new DOMException('Another answer arrived first', 'AbortError'));
    },
  };
}

/** A chat result; `recovery` is there when the first ask was not enough. */
export interface RecoveredResult extends ChatResult {
  recovery?: Attempt[];
  /** The other model that was asked and wrote this answer; absent when the model asked for did. */
  substitute?: string;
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

/** Longest another ask of the same model waits to learn whether `temperature` is refused. */
const PROBE_MS = 5_000;

/**
 * Refusals that hold for every model. Any other failure of a later ask (a larger
 * cap that is too large, a model the key may not use) only rules out that ask.
 */
export function endsRecovery(error: FlareApiError): boolean {
  return error.status === 401 || error.status === 429 || ['origin_not_allowed', 'project_paused'].includes(error.code);
}

interface Ask {
  model: string;
  maxTokens?: number;
  /** Gives back the place a parallel ask took in the limiter. */
  release?: () => void;
}

/** A piece of an answer that is still arriving. */
export interface Delta {
  /** The model asked. */
  asked: string;
  /** Names one HTTP answer of this call. */
  stream: string;
  text: string;
}

/** One ask and how it ended. */
interface Outcome {
  ask: Ask;
  attempt: Attempt;
  answer?: ChatResult;
  error?: unknown;
}

/** Failures after which the same model and a fallback are asked at the same time. */
const HEDGED = new Set(['empty_response', 'timeout']);

export async function chatWithRecovery(
  context: FlareContext,
  request: ChatRequest & { model: string },
  options: {
    onRetry?: (retry: RetryNotice) => void;
    onRecovery?: (notice: RecoveryNotice) => void;
    onDelta?: (delta: Delta) => void;
    /** A cut-off answer this accepts is all that is needed. */
    accept?: (content: string) => boolean;
    /** The call as a whole is an extra one: its first ask is treated like a later one. */
    extra?: boolean;
    /** The first ask may use only half of the time left, so that another can follow. */
    leaveTime?: boolean;
    /** Filled with the asks as they start, for a caller that may stop waiting. */
    log?: Attempt[];
  } = {}
): Promise<RecoveredResult> {
  const { signal } = context;
  const maxAttempts = attemptsAllowed(context);
  const fallbacks = context.recovery?.fallbackModels ?? recoveryDefaults.fallbackModels;
  const deadline = recoveryDeadline(context);
  const askTimeout = context.recovery?.askTimeoutMs ?? recoveryDefaults.askTimeoutMs;
  const health = context.recoveryRun?.health ?? createRunHealth();
  const limiter = context.recoveryRun?.limiter;
  const [roomy, roomiest] = recoveryDefaults.maxTokens;
  /** The next larger `max_tokens`; none when there is none, or when the command set a limit. */
  const larger = (cap: number | undefined) =>
    request.maxTokens !== undefined
      ? undefined
      : cap === undefined || cap < roomy
        ? roomy
        : cap < roomiest
          ? roomiest
          : undefined;

  /** An empty answer had no room to say anything: that outweighs the command's `max:`. */
  let starved = false;
  const roomier = (cap: number | undefined) => Math.max(cap ?? 0, cap !== undefined && cap >= roomy ? roomiest : roomy);

  const original = request.model;
  const resolved = resolveModelId(original, context.provider.defaultModel);
  const tried = new Set<string>([original, resolved]);
  const attempts = options.log ?? [];
  let longest: { answer: ChatResult; model: string } | undefined;
  let failure: FlareApiError | undefined;
  let last: FlareApiError | undefined;
  let askedAgain = false;
  let outages = 0;

  /** A fallback no other call has had, preferably one the command does not list. */
  const nextFallback = (): string | undefined => {
    const open = fallbacks.filter((m) => !tried.has(m) && !health.bad.has(m));
    const next =
      open.find((m) => !health.claimed.has(m) && !health.listed.has(m)) ??
      open.find((m) => !health.claimed.has(m)) ??
      open[0];
    if (next !== undefined) {
      tried.add(next);
      health.claimed.add(next);
    }
    return next;
  };
  const fallbackAsk = (): Ask[] => {
    const model = nextFallback();
    return model === undefined ? [] : [{ model, maxTokens: starved ? roomier(request.maxTokens) : (request.maxTokens ?? roomy) }];
  };

  /** Every ask after the first needs time, a call left within the run and a relay that is there. */
  const admit = () =>
    attempts.length === 0 ||
    (attempts.length < maxAttempts &&
      Date.now() < deadline &&
      health.outages < Math.max(maxAttempts, recoveryDefaults.maxAttempts) &&
      context.recoveryRun?.allowance.take() !== false);

  const start = (ask: Ask) => {
    const first = attempts.length === 0;
    const later = !first || !!options.extra;
    if (!first) {
      try {
        const code = [...attempts].reverse().find((a) => a.errorCode)?.errorCode ?? 'truncated';
        options.onRecovery?.({ next: ask.model, code, attempt: attempts.length });
      } catch {
        // A listener must not break the request.
      }
    }
    const provider = later
      ? { ...context.provider, retry: { ...context.provider.retry, attempts: Math.min(2, context.provider.retry.attempts) } }
      : context.provider;
    const attempt: Attempt = {
      model: ask.model,
      ok: false,
      ...(ask.maxTokens === undefined ? {} : { maxTokens: ask.maxTokens }),
    };
    attempts.push(attempt);
    const number = attempts.length;
    const { onDelta } = options;
    const left = deadline - Date.now();
    const share = first && options.leaveTime && maxAttempts > 1 ? left / 2 : left;
    const bound = until(Date.now() + Math.min(askTimeout, share), signal);
    const sent = { temperature: false };
    // Asks of one model that start together learn a refusal from the first of them.
    const gate = health.noTemperature.has(ask.model) ? undefined : health.probes.get(ask.model);
    let learned: (() => void) | undefined;
    if (request.temperature !== undefined && !health.probes.has(ask.model) && !health.noTemperature.has(ask.model)) {
      health.probes.set(
        ask.model,
        new Promise<void>((resolve) => {
          const slow = setTimeout(resolve, PROBE_MS);
          learned = () => {
            // Settled: later asks have nothing to wait for.
            health.probes.set(ask.model, null);
            clearTimeout(slow);
            resolve();
          };
        })
      );
    }
    const send = () => {
      if (bound.signal.aborted) return Promise.reject(abortReason(bound.signal));
      const temperature = health.noTemperature.has(ask.model) ? undefined : request.temperature;
      sent.temperature = temperature !== undefined;
      return chatToEnd(
        context.httpClient,
        provider,
        { ...request, model: ask.model, maxTokens: ask.maxTokens, temperature },
        {
          signal: bound.signal,
          onRetry: options.onRetry,
          onResponse: learned,
          ...(onDelta
            ? { onDelta: (text: string, broken: number) => onDelta({ asked: ask.model, stream: `${number}.${broken}`, text }) }
            : {}),
          timeoutMs: later ? recoveryDefaults.timeoutMs : apiConfig.relay.timeout,
          // Recovery itself asks again after a broken stream.
          ...(later ? { streamAttempts: 1 } : {}),
        }
      );
    };
    const done: Promise<Outcome> = (gate ? gate.then(send) : send())
      .then(
        (answer): Outcome => ({ ask, attempt, answer }),
        (error: unknown): Outcome => {
          // Noted before the asks that wait for it go on.
          if (sent.temperature && error instanceof FlareApiError && refusesTemperature(error)) {
            health.noTemperature.add(ask.model);
          }
          return { ask, attempt, error };
        }
      )
      .finally(() => {
        learned?.();
        bound.clear();
        ask.release?.();
      });
    return { done, bound, attempt, ask, sent };
  };

  let wave: Ask[] = [{ model: original, maxTokens: request.maxTokens }];

  while (wave.length > 0) {
    if (signal?.aborted) throw abortReason(signal);
    const running: ReturnType<typeof start>[] = [];
    for (const ask of wave) {
      if (admit()) running.push(start(ask));
      else ask.release?.();
    }
    if (running.length === 0) break;

    const next: Ask[] = [];
    let cut: Ask | undefined;
    let failed: { ask: Ask; error: FlareApiError } | undefined;
    let pauseMs = 0;
    const pending = new Set(running);
    while (pending.size > 0) {
      const { outcome, from } = await Promise.race(
        [...pending].map((from) => from.done.then((outcome) => ({ outcome, from })))
      );
      pending.delete(from);
      const { ask, attempt, answer, error } = outcome;
      if (signal?.aborted) throw abortReason(signal);

      if (answer) {
        health.outages = 0;
        attempt.ok = true;
        attempt.answeredBy = answer.model;
        if (answer.usage) attempt.usage = answer.usage;
        if (answer.finishReason !== 'length' || options.accept?.(answer.content)) {
          // The first complete answer wins; the others are not waited for.
          for (const other of pending) {
            other.attempt.errorCode = 'cancelled';
            other.bound.cancel();
            other.ask.release?.();
          }
          return report(answer, ask.model, original, attempts);
        }
        // Cut off: ask the same model for the whole of it, and keep the longest.
        attempt.errorCode = 'truncated';
        if (!longest || answer.content.length > longest.answer.content.length) longest = { answer, model: ask.model };
        cut = ask;
        continue;
      }

      if (!(error instanceof FlareApiError)) throw error;
      // Until an ask got as far as an answer, the request itself is in doubt.
      const unproven = !failure && !longest;
      attempt.errorCode = error.code;
      if (error.usage) attempt.usage = error.usage;
      last = error;
      if (from.sent.temperature && refusesTemperature(error)) {
        next.push({ model: ask.model, maxTokens: ask.maxTokens });
        continue;
      }
      if (unproven ? !recoverable(error) : endsRecovery(error)) {
        for (const other of pending) other.bound.cancel();
        if (longest) return report(longest.answer, longest.model, original, attempts);
        throw exhausted(error, attempts);
      }
      failure ??= error;
      failed = { ask, error };
      if (ask.model !== original && !unavailable(error)) health.bad.add(ask.model);
      if (unavailable(error)) {
        health.outages++;
        const { baseDelayMs, maxDelayMs } = context.provider.retry;
        pauseMs = Math.min(error.retryAfterMs ?? baseDelayMs * 2 ** ++outages, maxDelayMs);
      }
    }

    if (next.length === 0 && cut) {
      const cap = larger(cut.maxTokens);
      if (cap !== undefined) next.push({ model: cut.model, maxTokens: cap });
    } else if (next.length === 0 && failed && !longest) {
      // A complete answer is what is missing; after a cut-off one, a failure ends the search.
      starved ||= failed.error.code === 'empty_response';
      if (failed.ask.model === original && !askedAgain) {
        askedAgain = true;
        next.push({ model: original, maxTokens: starved ? roomier(failed.ask.maxTokens) : (larger(failed.ask.maxTokens) ?? failed.ask.maxTokens) });
        if (HEDGED.has(failed.error.code) && attempts.length + 2 <= maxAttempts) {
          // Only with a free place: waiting for one here could wait for ourselves.
          const release = limiter ? limiter.tryAcquire?.() : () => {};
          if (release) {
            const [other] = fallbackAsk();
            if (other) next.push({ ...other, release: once(release) });
            else release();
          }
        }
      } else {
        next.push(...fallbackAsk());
      }
    }
    wave = next;
    if (pauseMs && wave.length > 0 && attempts.length < maxAttempts) {
      await sleep(Math.min(pauseMs, Math.max(0, deadline - Date.now())), signal);
    }
  }

  if (longest) return report(longest.answer, longest.model, original, attempts);
  throw exhausted(failure ?? last!, attempts);
}

function once(release: () => void): () => void {
  let done = false;
  return () => {
    if (!done) release();
    done = true;
  };
}

function report(answer: ChatResult, asked: string, original: string, attempts: Attempt[]): RecoveredResult {
  return {
    ...answer,
    ...(attempts.length > 1 ? { recovery: attempts } : {}),
    ...(asked === original ? {} : { substitute: asked }),
  };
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
