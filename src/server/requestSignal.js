// START: requestSignal function
/**
 * An abort signal that fires when the caller goes away before the response is
 * sent, or when `parent` aborts.
 */
export function requestSignal(res, parent) {
  const controller = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) controller.abort();
  });
  return parent ? AbortSignal.any([parent, controller.signal]) : controller.signal;
}
// END: requestSignal function
