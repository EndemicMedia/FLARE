/**
 * Authenticated request with the retry policy.
 */
import type { HttpClient, HttpResponse, RequestOptions } from '../transport/types.js';
import type { ProviderConfig } from './provider.js';
import { FlareApiError, errorFromResponse } from './errors.js';

export interface RelayRequest {
  method: 'GET' | 'POST';
  /** Path on the relay, e.g. '/v1/models'. */
  path: string;
  body?: Record<string, unknown>;
  model?: string;
  timeout?: number;
  signal?: AbortSignal;
  responseType?: RequestOptions['responseType'];
  /**
   * False for requests that must not be sent twice (starting a job): only a
   * refusal by the rate limit is retried then.
   */
  idempotent?: boolean;
  /** Called before the wait for another attempt. */
  onRetry?: (retry: RetryNotice) => void;
}

/** A refused or failed attempt that will be tried again. */
export interface RetryNotice {
  /** How long until the next attempt. */
  delayMs: number;
  code: string;
  /** 0 when there was no response. */
  status: number;
  /** The attempt that failed, from 1. */
  attempt: number;
}

export function abortReason(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException('This operation was aborted', 'AbortError');
}

/** Resolve after `ms`, or reject as soon as the signal aborts. */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortReason(signal));
    const onAbort = () => {
      clearTimeout(id);
      reject(abortReason(signal!));
    };
    const id = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/** Refusals that say nothing was started, and that a later attempt can succeed. */
const RATE_LIMIT_CODES = new Set(['rate_limited', 'http_429']);
/** 502 codes that give the same answer when sent again. */
const PERMANENT_502 = new Set(['upstream_4xx', 'upstream_auth_failed']);

function isRetryable(error: FlareApiError, idempotent: boolean): boolean {
  if (error.status === 429) return RATE_LIMIT_CODES.has(error.code);
  if (!idempotent) return false;
  if (error.code === 'network_error') return true;
  if (error.status === 504) return true;
  // A relay that is restarting answers 503 for a moment, with or without saying so.
  if (error.status === 503) return error.code === 'broker_restarting' || error.code === 'http_503';
  return error.status === 502 && !PERMANENT_502.has(error.code);
}

export async function relayRequest(
  httpClient: HttpClient,
  provider: ProviderConfig,
  request: RelayRequest
): Promise<HttpResponse> {
  const { method, path, body, model, signal, idempotent = true } = request;
  const url = `${provider.baseUrl}${path}`;
  const { attempts, baseDelayMs, maxDelayMs } = provider.retry;

  for (let attempt = 1; ; attempt++) {
    if (signal?.aborted) throw abortReason(signal);
    const options: RequestOptions = {
      headers: provider.authHeaders(),
      timeout: request.timeout,
      signal,
      responseType: request.responseType,
    };

    let failure: FlareApiError;
    try {
      const response =
        method === 'GET'
          ? await httpClient.get(url, options)
          : await httpClient.post(url, body ?? {}, options);
      if (response.status < 400) return response;
      failure = errorFromResponse(response, model);
    } catch (error: unknown) {
      if (signal?.aborted) throw abortReason(signal);
      const timedOut = (error as { name?: string })?.name === 'TimeoutError';
      failure = new FlareApiError({
        code: timedOut ? 'timeout' : 'network_error',
        message: error instanceof Error ? error.message : String(error),
        model,
      });
    }

    failure.attempts = attempt;
    if (attempt >= attempts || !isRetryable(failure, idempotent)) throw failure;
    // Asked to wait longer than we are willing to: an earlier retry would only be refused.
    if (failure.retryAfterMs !== undefined && failure.retryAfterMs > maxDelayMs) throw failure;
    const backoff = baseDelayMs * 2 ** (attempt - 1);
    const delayMs = Math.min(failure.retryAfterMs ?? backoff, maxDelayMs);
    try {
      request.onRetry?.({ delayMs, code: failure.code, status: failure.status, attempt });
    } catch {
      // A listener must not break the request.
    }
    await sleep(delayMs, signal);
  }
}
