// START: createRunLimiter function
/**
 * The limiter of one request: at most `concurrency` of its calls in flight, and
 * each also takes a place of the server-wide limiter.
 */
import { createLimiter } from '../../packages/core/dist/index.js';

export function createRunLimiter(shared, concurrency) {
  const own = createLimiter(concurrency);
  return {
    run: (task, signal) => own.run(() => shared.run(task, signal), signal),
    tryAcquire: () => {
      const mine = own.tryAcquire();
      if (!mine) return null;
      const theirs = shared.tryAcquire?.();
      if (!theirs) return mine(), null;
      return () => (theirs(), mine());
    }
  };
}
// END: createRunLimiter function
