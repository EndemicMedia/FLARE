// START: mediaModelsRoute function
/**
 * GET /media-models: the relay's image and audio models. `?modality=image`
 * keeps one kind.
 */
import { sendError } from '../sendError.js';

export function mediaModelsRoute(services) {
  return async (req, res) => {
    try {
      const { modality } = req.query;
      const models = await services.catalog.mediaModels();
      res.json({
        success: true,
        models: models
          .filter((model) => !modality || model.modality === modality)
          .map(({ raw, ...model }) => model)
      });
    } catch (error) {
      sendError(res, error);
    }
  };
}
// END: mediaModelsRoute function
