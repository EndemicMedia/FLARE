/**
 * Model lists from the relay, with the routing aliases as offline fallback.
 */
import { fallbackModelIds, type HttpClient, type ModelInfo } from '@flare/core';
import { createUiRelayClient } from '../engine/provider';
import { logger } from '../utils/logger';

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

/** Ids for the image node; 'auto' is always first. */
export async function fetchImageModels(httpClient?: HttpClient): Promise<string[]> {
  try {
    const models = await shared(httpClient).listMediaModels();
    const ids = models.filter((m) => m.endpoints.includes('/v1/image')).map((m) => m.id);
    return ['auto', ...ids.filter((id) => id !== 'auto')];
  } catch (error) {
    logger.warn('Failed to fetch image models:', error);
    return ['auto'];
  }
}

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
