/**
 * Browser key handling: `#api_key=` hand-off, then the saved key, then keyless.
 * Only relay keys (rk_) are accepted: any other bearer token would turn a
 * working keyless call into a 401.
 */
import { createRelayClient, type RelayClient, type RelayClientOptions } from './client.js';

export const RELAY_KEY_STORAGE = 'flareRelayKey';

export function isRelayKey(value: unknown): value is string {
  return typeof value === 'string' && /^rk_\S+$/.test(value.trim());
}

/** Kept for the page's lifetime so a hash key works even when storage is blocked. */
let sessionKey: string | null = null;

/** The saved key, or null. A pure read. */
export function getStoredApiKey(): string | null {
  try {
    const stored = globalThis.localStorage?.getItem(RELAY_KEY_STORAGE);
    if (isRelayKey(stored)) return stored.trim();
  } catch {
    // storage blocked
  }
  return sessionKey;
}

/** Save a key; an empty string clears it. Returns false for a value that is not a relay key. */
export function storeApiKey(key: string): boolean {
  const trimmed = key.trim();
  if (!trimmed) {
    clearStoredApiKey();
    return true;
  }
  if (!isRelayKey(trimmed)) return false;
  sessionKey = trimmed;
  try {
    globalThis.localStorage?.setItem(RELAY_KEY_STORAGE, trimmed);
  } catch {
    // storage blocked: the key lasts until reload
  }
  return true;
}

export function clearStoredApiKey(): void {
  sessionKey = null;
  try {
    globalThis.localStorage?.removeItem(RELAY_KEY_STORAGE);
  } catch {
    // storage blocked
  }
}

/**
 * Call once on page load. Saves `api_key` from the URL hash if it is a relay key
 * and removes only that parameter from the URL, leaving the rest of the hash.
 */
export function consumeApiKeyFromHash(): void {
  const location = globalThis.location;
  if (!location?.hash) return;
  const parts = location.hash.slice(1).split('&');
  const isKey = (part: string) => part.startsWith('api_key=');
  const found = parts.find(isKey);
  if (found === undefined) return;

  const value = new URLSearchParams(found).get('api_key');
  if (value && isRelayKey(value)) storeApiKey(value);

  const rest = parts.filter((part) => !isKey(part)).join('&');
  const url = `${location.pathname}${location.search}${rest ? `#${rest}` : ''}`;
  globalThis.history?.replaceState(globalThis.history.state, '', url);
}

/** For plain pages: consume the hash, then use the saved key or go keyless. */
export function createBrowserRelayClient(options: RelayClientOptions = {}): RelayClient {
  consumeApiKeyFromHash();
  return createRelayClient({ apiKey: getStoredApiKey, ...options });
}
