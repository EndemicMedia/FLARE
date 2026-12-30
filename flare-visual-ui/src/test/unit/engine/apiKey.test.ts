import { describe, it, expect, beforeEach } from 'vitest';
import { consumeApiKeyFromHash, RELAY_KEY_STORAGE } from '@flare/core';
import { getApiKey, setApiKey, clearApiKey } from '../../../engine/apiKey';

describe('relay key resolution', () => {
  beforeEach(() => {
    clearApiKey();
    localStorage.clear();
    window.history.replaceState(null, '', '/');
  });

  it('is keyless by default', () => {
    expect(getApiKey()).toBe('');
  });

  it('ignores a key saved for the previous provider', () => {
    localStorage.setItem('flareApiKey', 'old-provider-key');
    localStorage.setItem(RELAY_KEY_STORAGE, 'old-provider-key');
    expect(getApiKey()).toBe('');
  });

  it('prefers a hash key over the saved one and strips only that parameter', () => {
    setApiKey('rk_saved');
    window.history.replaceState(null, '', '/#workflow=abc&api_key=rk_hash');
    consumeApiKeyFromHash();
    expect(getApiKey()).toBe('rk_hash');
    expect(window.location.hash).toBe('#workflow=abc');
  });

  it('does not change anything when read', () => {
    window.history.replaceState(null, '', '/#api_key=rk_hash');
    expect(getApiKey()).toBe('');
    expect(window.location.hash).toBe('#api_key=rk_hash');
  });

  it('refuses a value that is not a relay key', () => {
    expect(setApiKey('something-else')).toBe(false);
    expect(getApiKey()).toBe('');
  });
});
