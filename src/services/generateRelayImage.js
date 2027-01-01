// START: generateRelayImage function
/**
 * One image as a relay media job: submit, poll, return its public URL.
 * Pass `mediaModels` to reuse a model list already fetched and `client` to reuse
 * a relay client.
 */
import { apiConfig, createRelayClient, startImageJob, supportedSettings, usableImageModel, FlareApiError } from '../../packages/core/dist/index.js';

export async function generateRelayImage(params, context, waitOptions = {}, mediaModels, client) {
  const { prompt, model: wanted = apiConfig.relay.imageModel, width, height, seed } = params;
  // The relay's image models work in steps of 16 pixels.
  const snap = (side) => Math.round(side / 16) * 16;
  const relay = client ?? createRelayClient({ provider: context.provider, httpClient: context.httpClient });

  const settings = { width: snap(width), height: snap(height), ...(seed !== undefined && { seed }) };
  const listed = mediaModels ?? (await relay.listMediaModels());
  const model = usableImageModel(listed, wanted, prompt);
  const supported = supportedSettings(listed, model, settings);
  // `publish` gives a URL that can be embedded without the key.
  const body = { prompt, model, publish: true };
  waitOptions.signal?.throwIfAborted();
  // Not aborted midway: without the job id the job could not be cancelled.
  // waitForJob cancels it when the signal has fired meanwhile.
  const { handle, settings: accepted } = await startImageJob(relay, body, supported);
  const job = await relay.waitForJob(handle, waitOptions);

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
    width: accepted.width,
    height: accepted.height,
    seed: accepted.seed,
    provider: 'relay'
  };
}
// END: generateRelayImage function
