/**
 * Model ids and model-list parsing.
 */

/** Model ids of the previous provider, still present in saved workflows and old commands. */
export const legacyModelIds: Readonly<Record<string, string>> = {
  openai: 'auto',
  'openai-fast': 'auto',
  mistral: 'auto',
  gemini: 'auto',
  'nova-fast': 'auto',
  'qwen-coder': 'auto',
  deepseek: 'auto',
  bidara: 'auto',
  midijourney: 'auto',
};

export function resolveModelId(id: string | undefined, defaultModel = 'auto'): string {
  if (!id) return defaultModel;
  return Object.prototype.hasOwnProperty.call(legacyModelIds, id) ? legacyModelIds[id] : id;
}

/** Routing aliases, usable when the model list cannot be loaded. */
export const fallbackModelIds: readonly string[] = ['auto', 'auto:fast', 'auto:large'];

export interface ModelInfo {
  id: string;
  ownedBy: string;
  /** True for `auto` and `auto:*`. */
  isAlias: boolean;
  /** Only when the relay reports it. */
  contextWindow?: number;
  /** The entry as the relay sent it. */
  raw: Record<string, unknown>;
}

export interface MediaModelInfo {
  id: string;
  ownedBy: string;
  modality: string;
  endpoints: string[];
  /** Parameter specs: type, min, max, default, ... */
  params: Record<string, Record<string, unknown>>;
  license?: string;
  commercialOk?: boolean;
  raw: Record<string, unknown>;
}

function entries(body: unknown): Record<string, unknown>[] {
  const data = (body as { data?: unknown } | null)?.data;
  if (!Array.isArray(data)) return [];
  return data.filter((m): m is Record<string, unknown> => !!m && typeof m.id === 'string');
}

/** Parse GET /v1/models; routing aliases come first, order is otherwise kept. */
export function parseModelList(body: unknown): ModelInfo[] {
  const models = entries(body).map((raw): ModelInfo => {
    const id = raw.id as string;
    const context = raw.context_window ?? raw.context_length;
    return {
      id,
      ownedBy: typeof raw.owned_by === 'string' ? raw.owned_by : 'unknown',
      isAlias: id === 'auto' || id.startsWith('auto:'),
      ...(typeof context === 'number' ? { contextWindow: context } : {}),
      raw,
    };
  });
  return [...models.filter((m) => m.isAlias), ...models.filter((m) => !m.isAlias)];
}

/** Parse GET /v1/media/models. */
export function parseMediaModelList(body: unknown): MediaModelInfo[] {
  return entries(body).map((raw) => ({
    id: raw.id as string,
    ownedBy: typeof raw.owned_by === 'string' ? raw.owned_by : 'unknown',
    modality: typeof raw.modality === 'string' ? raw.modality : 'unknown',
    endpoints: Array.isArray(raw.endpoints) ? (raw.endpoints as string[]) : [],
    params: (raw.params ?? {}) as Record<string, Record<string, unknown>>,
    license: typeof raw.license === 'string' ? raw.license : undefined,
    commercialOk: typeof raw.commercial_ok === 'boolean' ? raw.commercial_ok : undefined,
    raw,
  }));
}
