// START: sendError function
/**
 * Send a failed request as JSON. `details` are added to the body.
 */
import { httpStatus } from './globals.js';
import { describeError } from './describeError.js';

export function sendError(res, error, details = {}) {
  const { status, body, retryAfter } = describeError(error);
  // Unexpected: the caller is told nothing, so the log has to say it.
  if (status === httpStatus.INTERNAL_ERROR) console.error('Unhandled request error:', error);
  if (retryAfter !== undefined) res.set('Retry-After', String(retryAfter));
  res.status(status).json({ ...body, ...details });
}
// END: sendError function
