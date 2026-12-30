/**
 * The relay client: the public API of the relay, bound to a provider config.
 */
import type { HttpClient } from '../transport/types.js';
import { FetchHttpClient } from '../transport/fetchAdapter.js';
import { createProviderConfig, type ProviderConfig, type ProviderOptions } from './provider.js';
import { relayRequest } from './request.js';
import { chat, chatStream, type ChatOptions, type ChatRequest, type ChatResult } from './chat.js';
import {
  startJob,
  waitForJob,
  fetchArtifact,
  cancelJob,
  type Job,
  type JobHandle,
  type JobKind,
  type JobRequest,
  type WaitOptions,
} from './media.js';
import { parseModelList, parseMediaModelList, type ModelInfo, type MediaModelInfo } from './models.js';

export interface RelayClient {
  provider: ProviderConfig;
  chat(request: ChatRequest, options?: ChatOptions): Promise<ChatResult>;
  chatStream(request: ChatRequest, onDelta: (text: string) => void, options?: ChatOptions): Promise<ChatResult>;
  /** Cached for five minutes per client and key. */
  listModels(options?: ChatOptions): Promise<ModelInfo[]>;
  listMediaModels(options?: ChatOptions): Promise<MediaModelInfo[]>;
  startJob(kind: JobKind, body: JobRequest, options?: ChatOptions): Promise<JobHandle>;
  waitForJob(handle: JobHandle, options?: WaitOptions): Promise<Job>;
  fetchArtifact(id: string, options?: ChatOptions): Promise<Blob>;
  cancelJob(id: string): Promise<void>;
}

export interface RelayClientOptions extends ProviderOptions {
  provider?: ProviderConfig;
  httpClient?: HttpClient;
}

const CACHE_MS = 5 * 60_000;

export function createRelayClient(options: RelayClientOptions = {}): RelayClient {
  const httpClient = options.httpClient ?? new FetchHttpClient();
  const provider = options.provider ?? createProviderConfig(options);
  const cache = new Map<string, { at: number; value: unknown }>();

  async function list<T>(path: string, parse: (body: unknown) => T, signal?: AbortSignal): Promise<T> {
    const key = `${path}\n${provider.authHeaders().Authorization ?? ''}`;
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.value as T;
    const response = await relayRequest(httpClient, provider, { method: 'GET', path, signal, timeout: 15000 });
    const value = parse(response.data);
    cache.set(key, { at: Date.now(), value });
    return value;
  }

  return {
    provider,
    chat: (request, opts) => chat(httpClient, provider, request, opts),
    chatStream: (request, onDelta, opts) => chatStream(httpClient, provider, request, onDelta, opts),
    listModels: (opts) => list('/v1/models?detail=full', parseModelList, opts?.signal),
    listMediaModels: (opts) => list('/v1/media/models', parseMediaModelList, opts?.signal),
    startJob: (kind, body, opts) => startJob(httpClient, provider, kind, body, opts),
    waitForJob: (handle, opts) => waitForJob(httpClient, provider, handle, opts),
    fetchArtifact: (id, opts) => fetchArtifact(httpClient, provider, id, opts),
    cancelJob: (id) => cancelJob(httpClient, provider, id),
  };
}
