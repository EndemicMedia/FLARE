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

export async function fetchAvailableModels(httpClient?: HttpClient): Promise<ModelOption[]> {
  try {
    const models = await shared(httpClient).listModels();
    if (models.length > 0) return models.map(toOption);
  } catch (error) {
    logger.warn('Failed to fetch models, using the routing aliases:', error);
  }
  return FALLBACK_MODELS;
}

export interface ImageModelOption {
  id: string;
  /** False when the model renders at a fixed size. */
  sizable: boolean;
  seedable: boolean;
}

const takes = (id: string, params?: object): ImageModelOption =>
  id === DEFAULT_IMAGE_MODEL && !params
    ? { id, sizable: false, seedable: false }
    : { id, sizable: !params || 'width' in params, seedable: !params || 'seed' in params };

/** Models for the image node: the default first, then 'auto'. */
export async function fetchImageModels(httpClient?: HttpClient): Promise<ImageModelOption[]> {
  const first = [DEFAULT_IMAGE_MODEL, 'auto'];
  try {
    const models = (await shared(httpClient).listMediaModels()).filter((m) => m.endpoints.includes('/v1/image'));
    const listed = new Map(models.map((m) => [m.id, m.params]));
    const ids = [...first, ...models.map((m) => m.id).filter((id) => !first.includes(id))];
    return ids.map((id) => takes(id, listed.get(id)));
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
