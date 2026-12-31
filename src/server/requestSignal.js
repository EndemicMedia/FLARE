// START: requestSignal function
/**
 * An abort signal for one request. It fires when the caller goes away before the
 * response is sent, when one of `parents` aborts, or after `timeoutMs`.
 */
import { setMaxListeners } from 'node:events';

export function requestSignal(res, parents = [], timeoutMs) {
  const controller = new AbortController();
  // Every queued and running call of the request listens to it.
  setMaxListeners(0, controller.signal);

  const cleanups = parents.filter(Boolean).map((parent) => {
    const forward = () => controller.abort(parent.reason);
    if (parent.aborted) forward();
    else parent.addEventListener('abort', forward, { once: true });
    return () => parent.removeEventListener('abort', forward);
  });
  if (timeoutMs) {
    const timer = setTimeout(() => {
      controller.abort(new DOMException('The request timed out', 'TimeoutError'));
    }, timeoutMs);
    cleanups.push(() => clearTimeout(timer));
  }

  res.on('close', () => {
    cleanups.forEach((cleanup) => cleanup());
    if (!res.writableEnded) controller.abort();
  });
  return controller.signal;
}
// END: requestSignal function
