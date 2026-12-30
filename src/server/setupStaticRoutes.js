// START: setupStaticRoutes function
/**
 * Setup static file routes
 * Serves the main page
 */
import path from 'path';

export function setupStaticRoutes(app, config) {
  // Serve the LLM comparison tool at the root path
  app.get('/', (req, res) => {
    res.sendFile(path.join(config.paths.static, 'index.html'));
  });
}
// END: setupStaticRoutes function
