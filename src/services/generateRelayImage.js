// START: generateRelayImage function
/**
 * One image as a relay media job: submit, poll, return its public URL.
 */
import { createRelayClient, FlareApiError } from '../../packages/core/dist/index.js';

export async function generateRelayImage(params, context, waitOptions = {}) {
  const { prompt, model, width, height, seed } = params;
  // The relay's image models work in steps of 16 pixels.
  const snap = (side) => Math.round(side / 16) * 16;
  const client = createRelayClient({ provider: context.provider, httpClient: context.httpClient });

  const body = {
    prompt,
    ...(model && { model }),
    width: snap(width),
    height: snap(height),
    ...(seed !== undefined && { seed }),
    // Gives a URL that can be embedded without the key.
    publish: true
  };
  const handle = await client.startJob('image', body, { signal: waitOptions.signal });
  const job = await client.waitForJob(handle, waitOptions);

  const imageUrl = job.artifacts?.[0]?.public_url;
  if (!imageUrl) {
    throw new FlareApiError({ code: 'invalid_response', message: 'The image job returned no public URL' });
  }

  return {
    success: true,
    imageUrl,
    model: job.model ?? handle.model ?? model ?? 'auto',
    prompt,
    width: body.width,
    height: body.height,
    seed,
    provider: 'relay'
  };
}
// END: generateRelayImage function
