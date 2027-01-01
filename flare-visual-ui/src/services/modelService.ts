/**
 * Model lists from the relay, with the routing aliases as offline fallback.
 */
import { fallbackModelIds, type HttpClient, type ModelInfo } from '@flare/core';
import { createUiRelayClient } from '../engine/provider';
import { logger } from '../utils/logger';
import { DEFAULT_IMAGE_MODEL } from '../engine/imageGeneration';

export interface ModelOption {
  id: string;
  name: string;
  description: string;
  provider: string;
  color: string;
  contextLength?: number;
  /** True for `auto` and `auto:*`. */
  isAlias: boolean;
}

const PROVIDER_COLORS: Record<string, string> = {
  openai: '#74aa9c',
  mistral: '#ff7000',
  google: '#4285f4',
  anthropic: '#d4a574',
  meta: '#0668e1',
  qwen: '#6366f1',
  deepseek: '#00d4aa',
  nvidia: '#76b900',
  default: '#6c757d',
};

function providerColor(provider: string): string {
  const normalized = provider.toLowerCase();
  const key = Object.keys(PROVIDER_COLORS).find((k) => normalized.includes(k));
  return PROVIDER_COLORS[key ?? 'default'];
}

function toOption(model: ModelInfo): ModelOption {
  return {
    id: model.id,
    name: model.id,
    description: model.isAlias ? 'Routing alias' : model.ownedBy,
    provider: model.ownedBy,
    color: providerColor(model.ownedBy),
    contextLength: model.contextWindow,
    isAlias: model.isAlias,
  };
}

export const FALLBACK_MODELS: ModelOption[] = fallbackModelIds.map((id) => ({
  id,
  name: id,
  description: 'Routing alias',
  provider: 'relay',
  color: PROVIDER_COLORS.default,
  isAlias: true,
}));

// One client, so that its five-minute model cache is shared by all nodes.
let client: ReturnType<typeof createUiRelayClient> | null = null;
const shared = (httpClient?: HttpClient) =>
  httpClient ? createUiRelayClient(httpClient) : (client ??= createUiRelayClient());

/** Selectors ask at the same moment: they share the one request in flight. */
let listing: Promise<ModelOption[]> | null = null;

async function loadModels(httpClient?: HttpClient): Promise<ModelOption[]> {
  try {
    const models = await shared(httpClient).listModels();
    if (models.length > 0) return models.map(toOption);
  } catch (error) {
    logger.warn('Failed to fetch models, using the routing aliases:', error);
  }
  return FALLBACK_MODELS;
}

/** Resolves to FALLBACK_MODELS itself when the list cannot be loaded. */
export function fetchAvailableModels(httpClient?: HttpClient): Promise<ModelOption[]> {
  if (httpClient) return loadModels(httpClient);
  return (listing ??= loadModels().finally(() => {
    listing = null;
  }));
}

export interface ImageModelOption {
  id: string;
  /** False when the model renders at a fixed size. */
  sizable: boolean;
  seedable: boolean;
  /** Further parameters the model lists, to build a form from. */
  extras?: ImageParam[];
}

export interface ImageParam {
  name: string;
  type: 'number' | 'integer' | 'boolean' | 'string';
  min?: number;
  max?: number;
  default?: string | number | boolean;
  /** Set when only these values are taken. */
  options?: string[];
}

/** Set elsewhere, not a creative setting, or only for editing an earlier image. */
const HANDLED_PARAMS = /^(prompt|width|height|size|seed|publish|model|image|strength|mask_|outpaint_)/;

function toImageParam(name: string, spec: Record<string, unknown>): ImageParam | null {
  const options = [spec.values, spec.enum, spec.options].find(Array.isArray) as unknown[] | undefined;
  const listed = String(spec.type ?? '');
  const type = ['number', 'integer', 'boolean', 'string'].includes(listed)
    ? (listed as ImageParam['type'])
    : options || name === 'format'
      ? 'string'
      : name === 'steps' || name === 'quality'
        ? 'integer'
        : null;
  if (!type) return null;
  const number = (value: unknown) => (typeof value === 'number' ? value : undefined);
  return {
    name,
    type,
    ...(number(spec.min) === undefined ? {} : { min: number(spec.min) }),
    ...(number(spec.max) === undefined ? {} : { max: number(spec.max) }),
    ...(['string', 'number', 'boolean'].includes(typeof spec.default) ? { default: spec.default as string } : {}),
    ...(options ? { options: options.map(String) } : {}),
  };
}

export const imageExtras = (params: Record<string, Record<string, unknown>> = {}): ImageParam[] =>
  Object.entries(params)
    .filter(([name]) => !HANDLED_PARAMS.test(name))
    .flatMap(([name, spec]) => toImageParam(name, spec ?? {}) ?? []);

const takes = (id: string, params?: Record<string, Record<string, unknown>>): ImageModelOption => {
  if (id === DEFAULT_IMAGE_MODEL && !params) return { id, sizable: false, seedable: false };
  const extras = imageExtras(params);
  return {
    id,
    sizable: !params || 'width' in params,
    seedable: !params || 'seed' in params,
    ...(extras.length ? { extras } : {}),
  };
};

/** Models for the image node: the default first, then 'auto'. */
export async function fetchImageModels(httpClient?: HttpClient): Promise<ImageModelOption[]> {
  const first = [DEFAULT_IMAGE_MODEL, 'auto'];
  try {
    const models = (await shared(httpClient).listMediaModels()).filter((m) => m.endpoints.includes('/v1/image'));
    const listed = new Map(models.map((m) => [m.id, m.params]));
    const ids = [...first, ...models.map((m) => m.id).filter((id) => !first.includes(id))];
    // 'auto' becomes one of the listed models, so it takes what any of them takes.
    const auto = models.length ? Object.assign({}, ...models.map((m) => m.params)) : undefined;
    return ids.map((id) =>
      id === 'auto' ? { ...takes(id, auto), extras: undefined } : takes(id, listed.get(id))
    );
  } catch (error) {
    logger.warn('Failed to fetch image models:', error);
    return first.map((id) => takes(id));
  }
}

/** What to show before the list arrives, or for a model it does not name. */
export const imageModelOption = (models: ImageModelOption[], id: string): ImageModelOption =>
  models.find((m) => m.id === id) ?? takes(id);

export function getModelById(models: ModelOption[], modelId: string): ModelOption | undefined {
  return models.find((m) => m.id === modelId);
}

export function searchModels(models: ModelOption[], query: string): ModelOption[] {
  if (!query.trim()) return models;
  const lower = query.toLowerCase();
  return models.filter((m) =>
    [m.name, m.id, m.description, m.provider].some((field) => field.toLowerCase().includes(lower))
  );
}
