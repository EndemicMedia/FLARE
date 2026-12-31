// START: setupApiRoutes function
/**
 * Setup API routes for FLARE processing
 */
import { processFlareRoute } from './routes/processFlareRoute.js';
import { processTextRoute } from './routes/processTextRoute.js';
import { parseFlareRoute } from './routes/parseFlareRoute.js';
import { estimateRoute } from './routes/estimateRoute.js';
import { modelsRoute } from './routes/modelsRoute.js';
import { mediaModelsRoute } from './routes/mediaModelsRoute.js';
import { examplesRoute } from './routes/examplesRoute.js';
import { healthRoute } from './routes/healthRoute.js';
import { generateImage } from './routes/generateImage.js';

export function setupApiRoutes(app, context, config, services) {
  app.post('/process-flare', processFlareRoute(context, config, services));
  app.post('/process-text', processTextRoute(context, config, services));
  app.post('/parse-flare', parseFlareRoute());
  app.post('/estimate', estimateRoute(config));
  app.post('/generate-image', generateImage(context, config, services));
  app.get('/models', modelsRoute(services));
  app.get('/media-models', mediaModelsRoute(services));
  app.get('/examples', examplesRoute());
  app.get('/health', healthRoute(context));
}
// END: setupApiRoutes function
