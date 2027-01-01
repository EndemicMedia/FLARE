import { apiConfig } from '../config/defaults.js';
import type { MediaModelInfo } from './models.js';
import type { FlareApiError } from './errors.js';
import type { JobHandle, JobRequest } from './media.js';
import type { RelayClient } from './client.js';

/**
 * Drop the settings a media model does not take; the relay rejects them.
 * `auto` becomes one of the image models on offer, so it takes what any of them
 * takes. An unlisted model is left for the relay to judge.
 */
export function supportedSettings<T extends object>(
  models: MediaModelInfo[],
  model: string,
  settings: T
): Partial<T> {
  const candidates = models.filter((m) =>
    model === 'auto' ? m.modality === 'image' || m.endpoints.includes('/v1/image') : m.id === model
  );
  if (candidates.length === 0) return { ...settings };
  return Object.fromEntries(
    Object.entries(settings).filter(([name]) => candidates.some((m) => name in m.params))
  ) as Partial<T>;
}

/**
 * Start an image job. `auto` may be routed to a model that does not take the
 * settings; the relay then refuses the request, and it is sent without them.
 * `settings` in the result are those the job runs with.
 */
export async function startImageJob<T extends object>(
  client: Pick<RelayClient, 'startJob'>,
  request: JobRequest,
  settings: T,
  options: { signal?: AbortSignal } = {}
): Promise<{ handle: JobHandle; settings: Partial<T> }> {
  try {
    return { handle: await client.startJob('image', { ...request, ...settings }, options), settings };
  } catch (error: unknown) {
    const refused = (error as FlareApiError).code === 'invalid_param';
    if (!refused || request.model !== 'auto' || Object.keys(settings).length === 0) throw error;
    return { handle: await client.startJob('image', request, options), settings: {} };
  }
}

/**
 * The default image model, or 'auto' where it cannot serve the request: the relay
 * does not offer it, or the prompt is longer than it takes. Other choices stand.
 */
export function usableImageModel(models: MediaModelInfo[], model: string, prompt: string): string {
  if (model !== apiConfig.relay.imageModel) return model;
  const listed = models.find((m) => m.id === model);
  if (!listed) return 'auto';
  const limit = (listed.params?.prompt as { max_length?: number } | undefined)?.max_length;
  return limit && prompt.length > limit ? 'auto' : model;
}
