/**
 * FlareContext — dependency injection container for the FLARE engine.
 * All I/O (HTTP, provider, credentials) is injected here.
 */
import type { HttpClient } from '../transport/types.js';
import { FetchHttpClient } from '../transport/fetchAdapter.js';
import { createProviderConfig, type ProviderConfig, type ProviderOptions } from '../relay/provider.js';
import type { RunOptions } from '../core/types.js';
import type { RecoveryRun } from '../models/recover.js';

/** `signal`, `maxCalls`, `concurrency`, `limiter` and `onEvent` apply to every run. */
export interface FlareContext extends RunOptions {
  httpClient: HttpClient;
  provider: ProviderConfig;
  /** Set by the engine: what is left for recovery in the current run. */
  recoveryRun?: RecoveryRun;
}

export interface ContextOptions extends ProviderOptions, RunOptions {
  httpClient?: HttpClient;
}

/**
 * Create a context. There is no default key: without `apiKey` (or RELAY_API_KEY
 * in Node) requests are sent keyless.
 */
export function createContext(options: ContextOptions = {}): FlareContext {
  const { signal, maxCalls, concurrency, limiter, onEvent, recovery, callAllowance, stragglers, variables, cache, majorityAsked } = options;
  return {
    httpClient: options.httpClient ?? new FetchHttpClient(),
    provider: createProviderConfig(options),
    signal,
    ...(maxCalls === undefined ? {} : { maxCalls }),
    ...(concurrency === undefined ? {} : { concurrency }),
    ...(limiter === undefined ? {} : { limiter }),
    ...(onEvent === undefined ? {} : { onEvent }),
    ...(recovery === undefined ? {} : { recovery }),
    ...(stragglers === undefined ? {} : { stragglers }),
    ...(callAllowance === undefined ? {} : { callAllowance }),
    ...(variables === undefined ? {} : { variables }),
    ...(cache === undefined ? {} : { cache }),
    ...(majorityAsked === undefined ? {} : { majorityAsked }),
  };
}
