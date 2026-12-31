// START: setupRoutes function
/**
 * Setup all routes for Express app
 * Coordinates static routes and API routes
 */
import { setupStaticRoutes } from './setupStaticRoutes.js';
import { setupApiRoutes } from './setupApiRoutes.js';
import { setupInfoRoute } from './setupInfoRoute.js';

export function setupRoutes(app, config, context, services) {
  setupStaticRoutes(app, config);
  setupInfoRoute(app, config);
  setupApiRoutes(app, context, config, services);
}
// END: setupRoutes function
