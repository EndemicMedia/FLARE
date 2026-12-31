/**
 * The one place that says where the UI sends requests and with which key.
 */
import {
  createContext,
  createRelayClient,
  getStoredApiKey,
  type FlareContext,
  type HttpClient,
  type RunOptions,
} from '@flare/core';

/** `signal`, `maxCalls`, `concurrency`, `limiter` and `onEvent` of a run. */
export interface EngineOptions extends RunOptions {
  /** Injected in tests. */
  httpClient?: HttpClient;
}

function providerOptions() {
  return {
    apiKey: getStoredApiKey,
    // Empty means the relay's public base URL.
    baseUrl: (import.meta.env.VITE_RELAY_BASE_URL as string | undefined) || undefined,
  };
}

export function createEngineContext(options: EngineOptions = {}): FlareContext {
  return createContext({ ...providerOptions(), ...options });
}

export function createUiRelayClient(httpClient?: HttpClient) {
  return createRelayClient({ ...providerOptions(), httpClient });
}
