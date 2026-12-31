// START: setupNotFoundHandler function
/**
 * Answer unknown routes and methods as JSON. Register after the routes.
 */
import { httpStatus } from './globals.js';

export function setupNotFoundHandler(app) {
  app.use((req, res) => {
    res.status(httpStatus.NOT_FOUND).json({
      success: false,
      error: `Not found: ${req.method} ${req.path}`,
      code: 'not_found'
    });
  });
}
// END: setupNotFoundHandler function
