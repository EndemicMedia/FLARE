/**
 * Image generation as a relay media job: start, poll, download, object URL.
 */
import { createUiRelayClient } from './provider';
import type { HttpClient } from '@flare/core';

export interface ImageGenerationOptions {
  prompt: string;
  /** Default 'auto'. */
  model?: string;
  width?: number;
  height?: number;
  seed?: number | null;
}

/** Sizes must be multiples of 16 between 64 and 2048. */
export function clampDimension(value: number | undefined, fallback = 1024): number {
  const wanted = Number.isFinite(value) ? (value as number) : fallback;
  return Math.min(2048, Math.max(64, Math.round(wanted / 16) * 16));
}

/** The relay refuses negative seeds; without one it uses 0. */
export function clampSeed(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0;
}

/** Older workflows name image models of the previous provider. */
const LEGACY_IMAGE_MODELS = new Set(['flux', 'flux-realism', 'flux-anime', 'flux-3d', 'turbo']);

export function resolveImageModel(model: string | undefined): string {
  return !model || LEGACY_IMAGE_MODELS.has(model) ? 'auto' : model;
}

/** Returns an object URL for the finished image. */
export async function generateImage(
  options: ImageGenerationOptions,
  run: { signal?: AbortSignal; httpClient?: HttpClient } = {}
): Promise<string> {
  const prompt = options.prompt?.trim();
  if (!prompt) throw new Error('Image prompt is required');

  const client = createUiRelayClient(run.httpClient);
  const { signal } = run;
  const model = resolveImageModel(options.model);
  const settings: Record<string, number> = {
    width: clampDimension(options.width),
    height: clampDimension(options.height),
    ...(options.seed != null ? { seed: clampSeed(options.seed) } : {}),
  };
  // The relay rejects a setting the model does not take. `auto` takes them all.
  if (model !== 'auto') {
    const params = (await client.listMediaModels()).find((m) => m.id === model)?.params;
    if (params) {
      for (const name of Object.keys(settings)) if (!(name in params)) delete settings[name];
    }
  }
  const handle = await client.startJob('image', { prompt, model, ...settings }, { signal });
  const job = await client.waitForJob(handle, { signal });
  const artifact = job.artifacts?.[0];
  if (!artifact) throw new Error('The image job finished without a result');
  const blob = await client.fetchArtifact(artifact.id, { signal });
  return URL.createObjectURL(blob);
}
