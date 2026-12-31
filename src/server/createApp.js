// START: createApp function
/**
 * Build the Express app around a FlareContext, without listening.
 * Tests pass a context with a mock HttpClient.
 */
import express from 'express';
import { setupDraining } from './setupDraining.js';
import { setupMiddleware } from './setupMiddleware.js';
import { setupRoutes } from './setupRoutes.js';
import { setupNotFoundHandler } from './setupNotFoundHandler.js';
import { setupJsonErrorHandler } from './setupJsonErrorHandler.js';
import { createServices } from './createServices.js';
import { serverConfig } from './globals.js';
import { createContext } from '../../packages/core/dist/index.js';

export function createApp(context = createContext(), config = serverConfig) {
  const app = express();
  const services = createServices(context, config);
  app.disable('x-powered-by');
  app.locals.services = services;
  setupDraining(app);
  setupMiddleware(app, config);
  setupRoutes(app, config, context, services);
  setupNotFoundHandler(app);
  setupJsonErrorHandler(app);
  return app;
}
// END: createApp function
