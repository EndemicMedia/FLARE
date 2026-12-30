// START: createApp function
/**
 * Build the Express app around a FlareContext, without listening.
 * Tests pass a context with a mock HttpClient.
 */
import express from 'express';
import { setupMiddleware } from './setupMiddleware.js';
import { setupRoutes } from './setupRoutes.js';
import { setupNotFoundHandler } from './setupNotFoundHandler.js';
import { setupJsonErrorHandler } from './setupJsonErrorHandler.js';
import { serverConfig } from './globals.js';
import { createContext } from '../../packages/core/dist/index.js';

export function createApp(context = createContext(), config = serverConfig) {
  const app = express();
  setupMiddleware(app, config);
  setupRoutes(app, config, context);
  setupNotFoundHandler(app);
  setupJsonErrorHandler(app);
  return app;
}
// END: createApp function
