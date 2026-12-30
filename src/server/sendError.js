// START: sendError function
/**
 * Send a failed request: relay failures are 429/502, the rest 500.
 */
import { httpStatus } from './globals.js';

export function sendError(res, error, details = {}) {
  const relayFailure = error.name === 'FlareApiError';
  let status = httpStatus.INTERNAL_ERROR;
  if (relayFailure) {
    status = error.status === 429 ? httpStatus.TOO_MANY_REQUESTS : httpStatus.BAD_GATEWAY;
  }
  if (relayFailure && error.retryAfterMs !== undefined) {
    res.set('Retry-After', String(Math.ceil(error.retryAfterMs / 1000)));
  }
  res.status(status).json({
    success: false,
    error: error.message || 'Internal server error.',
    ...(relayFailure && { code: error.code }),
    ...details
  });
}
// END: sendError function
