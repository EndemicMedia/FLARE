// START: generateImage route handler
/**
 * Express route handler for image generation
 * POST /generate-image
 */
import { generateRelayImage } from '../../services/generateRelayImage.js';
import { sendError } from '../sendError.js';
import { httpStatus } from '../globals.js';

export function generateImage(context, config) {
  return async (req, res) => {
    const { prompt, model, width = 1024, height = 1024, seed, count = 1 } = req.body ?? {};
    const reject = (error) => res.status(httpStatus.BAD_REQUEST).json({ success: false, error });

    if (!prompt || typeof prompt !== 'string' || prompt.trim().length === 0) {
      return reject('Missing or invalid prompt. Please provide a text description for the image.');
    }
    const validSide = (side) => Number.isInteger(side) && side >= 256 && side <= 2048;
    if (!validSide(width) || !validSide(height)) {
      return reject('Image dimensions must be whole numbers between 256 and 2048 pixels');
    }
    if (!Number.isInteger(count) || count < 1 || count > config.maxImageCount) {
      return reject(`Count must be between 1 and ${config.maxImageCount}`);
    }
    if (seed !== undefined && !Number.isInteger(seed)) {
      return reject('Seed must be a whole number');
    }

    // Stop the jobs when the caller goes away.
    const controller = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) controller.abort();
    });
    const waitOptions = { ...config.imageWait, signal: controller.signal };

    try {
      const settled = await Promise.allSettled(
        Array.from({ length: count }, (_, i) => generateRelayImage(
          { prompt, model, width, height, seed: seed === undefined ? undefined : seed + i },
          context,
          waitOptions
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
