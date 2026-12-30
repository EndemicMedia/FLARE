/**
 * FlareContext — dependency injection container for the FLARE engine.
 * All I/O (HTTP, provider, credentials) is injected here.
 */
import type { HttpClient } from '../transport/types.js';
import { FetchHttpClient } from '../transport/fetchAdapter.js';
import { createProviderConfig, type ProviderConfig, type ProviderOptions } from '../relay/provider.js';

export interface FlareContext {
  httpClient: HttpClient;
  provider: ProviderConfig;
  /** Aborts all model calls made with this context. */
  signal?: AbortSignal;
}

export interface ContextOptions extends ProviderOptions {
  httpClient?: HttpClient;
  signal?: AbortSignal;
}

/**
 * Create a context. There is no default key: without `apiKey` (or RELAY_API_KEY
 * in Node) requests are sent keyless.
 */
export function createContext(options: ContextOptions = {}): FlareContext {
  return {
    httpClient: options.httpClient ?? new FetchHttpClient(),
    provider: createProviderConfig(options),
    signal: options.signal,
  };
}
