import { apiConfig } from '../config/defaults.js';
import type { MediaModelInfo } from './models.js';

/**
 * Drop the settings a media model does not take; the relay rejects them.
 * `auto` takes them all, and an unlisted model is left for the relay to judge.
 */
export function supportedSettings<T extends object>(
  models: MediaModelInfo[],
  model: string,
  settings: T
): Partial<T> {
  const params = model === 'auto' ? undefined : models.find((m) => m.id === model)?.params;
  if (!params) return { ...settings };
  return Object.fromEntries(Object.entries(settings).filter(([name]) => name in params)) as Partial<T>;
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
