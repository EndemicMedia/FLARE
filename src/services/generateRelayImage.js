// START: generateRelayImage function
/**
 * One image as a relay media job: submit, poll, return its public URL.
 * Pass `mediaModels` to reuse a model list already fetched.
 */
import { apiConfig, createRelayClient, supportedSettings, usableImageModel, FlareApiError } from '../../packages/core/dist/index.js';

export async function generateRelayImage(params, context, waitOptions = {}, mediaModels) {
  const { prompt, model: wanted = apiConfig.relay.imageModel, width, height, seed } = params;
  // The relay's image models work in steps of 16 pixels.
  const snap = (side) => Math.round(side / 16) * 16;
  const client = createRelayClient({ provider: context.provider, httpClient: context.httpClient });

  const settings = { width: snap(width), height: snap(height), ...(seed !== undefined && { seed }) };
  const listed = mediaModels ?? (wanted === 'auto' ? [] : await client.listMediaModels());
  const model = usableImageModel(listed, wanted, prompt);
  const accepted = supportedSettings(listed, model, settings);
  // `publish` gives a URL that can be embedded without the key.
  const body = { prompt, model, ...accepted, publish: true };
  const handle = await client.startJob('image', body, { signal: waitOptions.signal });
  const job = await client.waitForJob(handle, waitOptions);

  const imageUrl = job.artifacts?.[0]?.public_url;
  if (!imageUrl) {
    throw new FlareApiError({ code: 'invalid_response', message: 'The image job returned no public URL' });
  }

  return {
    success: true,
    imageUrl,
    model: job.model ?? handle.model ?? model,
    prompt,
    // Absent when the model renders at its own size.
    width: body.width,
    height: body.height,
    seed: body.seed,
    provider: 'relay'
  };
}
// END: generateRelayImage function
