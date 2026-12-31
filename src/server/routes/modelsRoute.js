// START: modelsRoute function
/**
 * GET /models: the relay's text models for the server's key, aliases first.
 */
import { sendError } from '../sendError.js';

export function modelsRoute(services) {
  return async (req, res) => {
    try {
      const models = await services.catalog.models();
      res.json({ success: true, models: models.map(({ raw, ...model }) => model) });
    } catch (error) {
      sendError(res, error);
    }
  };
}
// END: modelsRoute function
