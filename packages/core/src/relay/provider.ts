/**
 * Where requests go and how they are authenticated.
 */
import { apiConfig } from '../config/defaults.js';

export interface RetryPolicy {
  attempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
}

export interface ProviderConfig {
  /** No trailing slash. May be a relative prefix such as '/relay' for a dev proxy. */
  baseUrl: string;
  defaultModel: string;
  /** `{}` when keyless. Evaluated on every request. */
  authHeaders(): Record<string, string>;
  retry: RetryPolicy;
}

export interface ProviderOptions {
  baseUrl?: string;
  defaultModel?: string;
  apiKey?: string | (() => string | null | undefined);
  retry?: Partial<RetryPolicy>;
}

function env(name: string): string | undefined {
  return typeof process !== 'undefined' ? process.env?.[name] : undefined;
}

/** In Node, RELAY_BASE_URL and RELAY_API_KEY are used when the options are omitted. */
export function createProviderConfig(options: ProviderOptions = {}): ProviderConfig {
  const baseUrl = (options.baseUrl || env('RELAY_BASE_URL') || apiConfig.relay.baseUrl).replace(/\/+$/, '');
  return {
    baseUrl,
    defaultModel: options.defaultModel || apiConfig.relay.defaultModel,
    authHeaders(): Record<string, string> {
      const { apiKey } = options;
      // An explicit resolver that returns nothing means keyless: no env fallback.
      const key = typeof apiKey === 'function' ? apiKey() : apiKey || env('RELAY_API_KEY');
      return key ? { Authorization: `Bearer ${key}` } : {};
    },
    retry: { ...apiConfig.retry, ...options.retry },
  };
}
