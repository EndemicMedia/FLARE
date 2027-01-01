/**
 * Image generation as a relay media job: start, poll, download, object URL.
 */
import { createUiRelayClient } from './provider';
import { apiConfig, startImageJob, supportedSettings, usableImageModel, type HttpClient } from '@flare/core';

export interface ImageGenerationOptions {
  prompt: string;
  /** Default DEFAULT_IMAGE_MODEL. */
  model?: string;
  width?: number;
  height?: number;
  seed?: number | null;
  /** Other model parameters; sent only to a model that lists them. */
  params?: Record<string, string | number | boolean>;
}

/** Sizes must be multiples of 16 between 64 and 2048. */
export function clampDimension(value: number | undefined, fallback = 1024): number {
  const wanted = Number.isFinite(value) ? (value as number) : fallback;
  return Math.min(2048, Math.max(64, Math.round(wanted / 16) * 16));
}

/** How many images one Image node makes per run. */
export function imageCount(value: number | undefined): number {
  return Number.isFinite(value) ? Math.min(4, Math.max(1, Math.trunc(value as number))) : 1;
}

/** The relay refuses negative seeds; without one it uses 0. */
export function clampSeed(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0;
}

export const DEFAULT_IMAGE_MODEL: string = apiConfig.relay.imageModel;

/** Older workflows name image models of the previous provider. */
const LEGACY_IMAGE_MODELS = new Set(['flux', 'flux-realism', 'flux-anime', 'flux-3d', 'turbo']);

export function resolveImageModel(model: string | undefined): string {
  return !model || LEGACY_IMAGE_MODELS.has(model) ? DEFAULT_IMAGE_MODEL : model;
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
  const wanted = resolveImageModel(options.model);
  const settings: Record<string, number> = {
    width: clampDimension(options.width),
    height: clampDimension(options.height),
    ...(options.seed != null ? { seed: clampSeed(options.seed) } : {}),
  };
  // 'auto' works without the list: the relay then judges the settings.
  const listed = await client.listMediaModels({ signal }).catch((error: unknown) => {
    if (wanted !== 'auto' || signal?.aborted) throw error;
    return [];
  });
  const model = usableImageModel(listed, wanted, prompt);
  const takes = model === 'auto' ? undefined : listed.find((m) => m.id === model)?.params;
  const extras = Object.entries(options.params ?? {}).filter(([name, value]) => value !== '' && takes && name in takes);
  const accepted = { ...Object.fromEntries(extras), ...supportedSettings(listed, model, settings) };
  const { handle } = await startImageJob(client, { prompt, model }, accepted, { signal });
  const job = await client.waitForJob(handle, { signal });
  const artifact = job.artifacts?.[0];
  if (!artifact) throw new Error('The image job finished without a result');
  const blob = await client.fetchArtifact(artifact.id, { signal });
  const url = URL.createObjectURL(blob);
  extensions.set(url, /^image\/(png|jpeg|webp|gif)$/.exec(blob.type ?? '')?.[1] ?? 'png');
  return url;
}

const extensions = new Map<string, string>();

/** A file name for downloading a generated image. */
export const imageFileName = (url: string, index = 0): string =>
  `flare-image-${index + 1}.${(extensions.get(url) ?? 'png').replace('jpeg', 'jpg')}`;
