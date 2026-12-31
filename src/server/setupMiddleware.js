// START: setupMiddleware function
/**
 * Setup all middleware for Express app
 * Coordinates CORS, JSON parsing, and static files
 */
import { setupJsonParser } from './setupJsonParser.js';
import { setupCors } from './setupCors.js';
import { setupStaticFiles } from './setupStaticFiles.js';

export function setupMiddleware(app, config) {
  // CORS first, so that a refused body can still be read by the browser.
  setupCors(app);
  setupJsonParser(app, config.bodyLimit);
  setupStaticFiles(app, config.paths.static);
}
// END: setupMiddleware function
