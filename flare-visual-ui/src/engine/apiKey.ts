/**
 * Relay key handling in the browser (bring your own key).
 * Resolution order: URL hash '#api_key=rk_...' (consumed once in main.tsx) →
 * localStorage 'flareRelayKey' → no key (keyless). There is no default key.
 */
import { getStoredApiKey, storeApiKey, clearStoredApiKey } from '@flare/core';

/** The user's relay key, or '' when keyless. A pure read. */
export function getApiKey(): string {
  return getStoredApiKey() ?? '';
}

/** Persist a key. Returns false (and saves nothing) for a value that is not a relay key. */
export function setApiKey(key: string): boolean {
  return storeApiKey(key);
}

export function clearApiKey(): void {
  clearStoredApiKey();
}
