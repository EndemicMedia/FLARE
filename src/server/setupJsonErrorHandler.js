// START: setupJsonErrorHandler function
/**
 * Answer errors (bad JSON, oversized body, unhandled) as JSON without stack traces.
 * Register after the routes.
 */
import { httpStatus } from './globals.js';
import { sendError } from './sendError.js';
import { requestError } from '../services/requestError.js';

const BODY_ERRORS = {
  'entity.parse.failed': 'invalid_json',
  'entity.too.large': 'payload_too_large'
};

export function setupJsonErrorHandler(app) {
  // Express recognises an error handler by its four arguments.
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    const status = error.status || error.statusCode;
    if (status && status < httpStatus.INTERNAL_ERROR) {
      return sendError(res, requestError(status, BODY_ERRORS[error.type] ?? 'invalid_request', error.message));
    }
    sendError(res, error);
  });
}
// END: setupJsonErrorHandler function
