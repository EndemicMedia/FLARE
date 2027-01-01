// START: generateImage route handler
/**
 * Express route handler for image generation
 * POST /generate-image
 */
import { generateRelayImage } from '../../services/generateRelayImage.js';
import { readRunOptions } from '../../services/readRunOptions.js';
import { requestError } from '../../services/requestError.js';
import { sendError } from '../sendError.js';
import { requestSignal } from '../requestSignal.js';
import { apiConfig, usableImageModel } from '../../../packages/core/dist/index.js';

export function generateImage(context, config, services) {
  return async (req, res) => {
    const reject = (message) => requestError(400, 'invalid_request', message);
    try {
      const { prompt, model, width = 1024, height = 1024, seed, count = 1, options } = req.body ?? {};

      if (!prompt || typeof prompt !== 'string' || prompt.trim().length === 0) {
        throw reject('Missing or invalid prompt. Please provide a text description for the image.');
      }
      const validSide = (side) => Number.isInteger(side) && side >= 256 && side <= 2048;
      if (!validSide(width) || !validSide(height)) {
        throw reject('Image dimensions must be whole numbers between 256 and 2048 pixels');
      }
      if (!Number.isInteger(count) || count < 1 || count > config.maxImageCount) {
        throw reject(`Count must be between 1 and ${config.maxImageCount}`);
      }
      if (model !== undefined && (typeof model !== 'string' || model.trim() === '')) {
        throw reject('Model must be a non-empty string');
      }
      if (seed !== undefined && !Number.isInteger(seed)) {
        throw reject('Seed must be a whole number');
      }
      const { timeoutMs } = readRunOptions(options, config, 'image');

      // Stop the jobs when the caller goes away or time runs out.
      const signal = requestSignal(res, [context.signal, services.shutdown.signal], timeoutMs);
      const waitOptions = { ...config.imageWait, signal };

      // One model list for the whole request; `auto` also works without it.
      const wanted = model ?? apiConfig.relay.imageModel;
      const listed = await services.catalog.mediaModels().catch((error) => {
        if (wanted !== 'auto') throw error;
        return [];
      });
      const modality = listed.find((entry) => entry.id === wanted)?.modality;
      if (modality && modality !== 'image' && modality !== 'unknown') {
        throw reject(`Model ${wanted} is not an image model (${modality})`);
      }

      // Without different seeds several jobs could answer with the same picture.
      // One is made up only when every model that may serve the request takes it.
      const servers = listed.filter((entry) => (wanted === 'auto'
        ? entry.modality === 'image' || entry.endpoints.includes('/v1/image')
        : entry.id === usableImageModel(listed, wanted, prompt)));
      const numbered = count > 1 && servers.length > 0 && servers.every((entry) => 'seed' in entry.params);
      // A random start, so that repeating a request does not repeat its pictures.
      const base = seed ?? (numbered ? Math.floor(Math.random() * 2 ** 30) : undefined);
      const seedFor = (i) => (base === undefined ? undefined : base + i);

      const settled = await Promise.allSettled(
        Array.from({ length: count }, (_, i) => generateRelayImage(
          { prompt, model, width, height, seed: seedFor(i) },
          context,
          waitOptions,
          listed,
          services.client
        ))
      );
      const images = settled.filter((r) => r.status === 'fulfilled').map((r) => r.value);
      const failures = settled.filter((r) => r.status === 'rejected').map((r) => r.reason);
      if (images.length === 0) throw failures[0];

      if (count === 1) return res.json(images[0]);
      res.json({
        success: true,
        images,
        count: images.length,
        prompt,
        ...(failures.length > 0 && { errors: failures.map((error) => error.message) })
      });
    } catch (error) {
      console.error('❌ Image generation error:', error.message);
      if (!res.destroyed) sendError(res, error);
    }
  };
}
// END: generateImage route handler
