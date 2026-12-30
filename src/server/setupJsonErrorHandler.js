// START: setupJsonErrorHandler function
/**
 * Answer errors (bad JSON, oversized body, unhandled) as JSON without stack traces.
 * Register after the routes.
 */
import { httpStatus } from './globals.js';

export function setupJsonErrorHandler(app) {
  // Express recognises an error handler by its four arguments.
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    const status = error.status || error.statusCode || httpStatus.INTERNAL_ERROR;
    if (status >= httpStatus.INTERNAL_ERROR) console.error('Unhandled request error:', error);
    res.status(status).json({
      success: false,
      error: status < httpStatus.INTERNAL_ERROR ? error.message : 'Internal server error.'
    });
  });
}
// END: setupJsonErrorHandler function
