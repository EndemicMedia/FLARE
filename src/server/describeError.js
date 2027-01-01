// START: describeError function
/**
 * The HTTP status, JSON body and Retry-After of a failed request. Every error
 * body is `{ success: false, error, code, ... }`.
 */
import { httpStatus } from './globals.js';

const UNKNOWN_MODEL = new Set(['model_not_found', 'unknown_model']);

export function describeError(error) {
  const answer = (status, code, message, details) => ({
    status,
    body: { success: false, error: message, code, ...details }
  });

  if (error?.expose) return answer(error.status, error.code, error.message, error.details);
  if (error?.name === 'FlareParseError') {
    const { start, end, line, column } = error;
    return answer(httpStatus.BAD_REQUEST, error.code, error.message, { start, end, line, column });
  }
  if (error?.name === 'FlareReferenceError') {
    return answer(httpStatus.BAD_REQUEST, error.code, error.message, { reference: error.reference });
  }
  if (error?.name === 'FlareBudgetError') {
    const { estimate, maxCalls } = error;
    return answer(httpStatus.BAD_REQUEST, error.code, error.message, { estimate, maxCalls });
  }
  if (error?.name === 'FlareApiError') {
    const timedOut = error.status === httpStatus.GATEWAY_TIMEOUT || error.code === 'timeout';
    let status = httpStatus.BAD_GATEWAY;
    if (error.status === httpStatus.TOO_MANY_REQUESTS) status = httpStatus.TOO_MANY_REQUESTS;
    else if (error.status === httpStatus.SERVICE_UNAVAILABLE) status = httpStatus.SERVICE_UNAVAILABLE;
    else if (timedOut) status = httpStatus.GATEWAY_TIMEOUT;
    // The relay answered: the request names a model it does not have.
    else if (UNKNOWN_MODEL.has(error.code)) status = httpStatus.BAD_REQUEST;
    return {
      ...answer(status, error.code, error.message, {
        // Set when `strict` refused a fallback.
        ...(error.operation && { operation: error.operation, report: error.report })
      }),
      ...(error.retryAfterMs !== undefined && { retryAfter: Math.ceil(error.retryAfterMs / 1000) })
    };
  }
  if (error?.name === 'TimeoutError') {
    return answer(httpStatus.GATEWAY_TIMEOUT, 'request_timeout', 'The request took longer than the server allows.');
  }
  if (error?.name === 'ShutdownError') {
    return answer(httpStatus.SERVICE_UNAVAILABLE, 'shutting_down', 'The server is shutting down.');
  }
  return answer(httpStatus.INTERNAL_ERROR, 'internal_error', 'Internal server error.');
}
// END: describeError function
