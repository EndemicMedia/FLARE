/**
 * Opt-in cache of candidate answers. A run given one reuses the answer of the
 * same model to the same prompt and settings; operations are never cached.
 */
export interface CachedAnswer {
  response: string;
  answeredBy?: string;
}

export interface AnswerCache {
  get(key: string): CachedAnswer | undefined | Promise<CachedAnswer | undefined>;
  set(key: string, answer: CachedAnswer): void | Promise<void>;
}

/** Keeps the `max` most recently used answers in memory. */
export function createMemoryCache(max = 500): AnswerCache {
  const entries = new Map<string, CachedAnswer>();
  return {
    get(key) {
      const found = entries.get(key);
      if (found) {
        entries.delete(key);
        entries.set(key, found);
      }
      return found;
    },
    set(key, answer) {
      entries.delete(key);
      entries.set(key, answer);
      if (entries.size > max) entries.delete(entries.keys().next().value!);
    },
  };
}
