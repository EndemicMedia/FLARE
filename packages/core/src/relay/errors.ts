/**
 * One error type for every failed relay call. Branch on `code`, not on the message.
 */
import type { HttpResponse } from '../transport/types.js';

export interface FlareApiErrorInit {
  message: string;
  code: string;
  /** HTTP status; 0 when there was no response. */
  status?: number;
  type?: string;
  model?: string;
  retryAfterMs?: number;
  /** When a daily cap resets, as the relay reported it. */
  resetsAt?: string;
  attempts?: number;
}

export class FlareApiError extends Error {
  status: number;
  code: string;
  type?: string;
  model?: string;
  retryAfterMs?: number;
  resetsAt?: string;
  attempts: number;
  /** Token usage of an answer that was empty. */
  usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
  /** Every ask of a call that recovery could not save. */
  recovery?: import('../models/recover.js').Attempt[];

  constructor(init: FlareApiErrorInit) {
    super(init.message);
    this.name = 'FlareApiError';
    this.status = init.status ?? 0;
    this.code = init.code;
    this.type = init.type;
    this.model = init.model;
    this.retryAfterMs = init.retryAfterMs;
    this.resetsAt = init.resetsAt;
    this.attempts = init.attempts ?? 1;
  }
}

function parseRetryAfter(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(value);
  return Number.isNaN(date) ? undefined : Math.max(0, date - Date.now());
}

/** Build a FlareApiError from a response with status >= 400. */
export function errorFromResponse(response: HttpResponse, model?: string): FlareApiError {
  const body = (response.data as { error?: Record<string, unknown> } | null)?.error;
  const text = (value: unknown) => (typeof value === 'string' && value ? value : undefined);
  const code = text(body?.code) ?? `http_${response.status}`;
  return new FlareApiError({
    status: response.status,
    code,
    type: text(body?.type),
    message: text(body?.message) ?? `API error: ${response.status}`,
    model,
    retryAfterMs: parseRetryAfter(response.headers?.['retry-after']),
    resetsAt: text(body?.resets_at) ?? response.headers?.['x-ratelimit-reset'],
  });
}
