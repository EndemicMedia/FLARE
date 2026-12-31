/**
 * Run at most `max` tasks at a time, in the order asked.
 */
import { abortReason } from '../relay/request.js';

export interface Limiter {
  /** A task still waiting when `signal` aborts is rejected and never started. */
  run<T>(task: () => Promise<T>, signal?: AbortSignal): Promise<T>;
  /** Take a place only if one is free now; returns what gives it back. */
  tryAcquire?(): (() => void) | null;
}

export function createLimiter(max: number): Limiter {
  if (!(max >= 1)) throw new RangeError(`Concurrency must be at least 1, got ${max}`);
  let active = 0;
  const waiting: Array<() => void> = [];

  const acquire = (signal?: AbortSignal) =>
    new Promise<void>((resolve, reject) => {
      if (signal?.aborted) return reject(abortReason(signal));
      if (active < max) {
        active++;
        return resolve();
      }
      const start = () => {
        signal?.removeEventListener('abort', cancel);
        active++;
        resolve();
      };
      const cancel = () => {
        waiting.splice(waiting.indexOf(start), 1);
        reject(abortReason(signal!));
      };
      waiting.push(start);
      signal?.addEventListener('abort', cancel, { once: true });
    });

  const release = () => {
    active--;
    waiting.shift()?.();
  };

  return {
    async run(task, signal) {
      await acquire(signal);
      try {
        return await task();
      } finally {
        release();
      }
    },
    tryAcquire() {
      if (active >= max) return null;
      active++;
      return release;
    },
  };
}
