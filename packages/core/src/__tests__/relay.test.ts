import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import {
  createRelayClient,
  createBrowserRelayClient,
  FlareApiError,
  RELAY_KEY_STORAGE,
  consumeApiKeyFromHash,
  getStoredApiKey,
  storeApiKey,
  clearStoredApiKey,
} from '../relay/index.js';
import { createContext, executeModelQuery } from '../index.js';
import { apiConfig } from '../config/defaults.js';

const BASE = 'https://llm.endemicmedia.com';
const retry = { baseDelayMs: 1, maxDelayMs: 5 };

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: any;
}

/** Stub global fetch: the real FetchHttpClient runs, nothing leaves the process. */
function stubFetch(...replies: Array<Response | Error | (() => Response)>) {
  const calls: Call[] = [];
  let i = 0;
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    calls.push({
      url,
      method: init.method!,
      headers: init.headers as Record<string, string>,
      body: init.body ? JSON.parse(init.body as string) : undefined,
    });
    const reply = replies[Math.min(i++, replies.length - 1)];
    if (reply instanceof Error) throw reply;
    return typeof reply === 'function' ? reply() : reply.clone();
  });
  return calls;
}

const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), { status, headers });
const answer = (content: unknown, finish = 'stop', headers: Record<string, string> = {}) =>
  json({ model: 'm', choices: [{ message: { content }, finish_reason: finish }] }, 200, headers);
const failure = (status: number, code: string, headers: Record<string, string> = {}) =>
  json({ error: { type: 't', code, message: `msg ${code}` } }, status, headers);
const sse = (...chunks: string[]) =>
  () =>
    new Response(
      new ReadableStream({
        start(controller) {
          const bytes = new TextEncoder().encode(chunks.join(''));
          // Split mid-character and mid-line on purpose.
          for (let i = 0; i < bytes.length; i += 3) controller.enqueue(bytes.slice(i, i + 3));
          controller.close();
        },
      })
    );
const hello = { messages: [{ role: 'user' as const, content: 'hi' }] };
const client = (apiKey: string | (() => null) = () => null) => createRelayClient({ apiKey, retry });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('chat requests', () => {
  it('posts to the relay without any key when keyless', async () => {
    const calls = stubFetch(answer('yo', 'stop', { 'X-Broker-Model': 'real-model' }));
    const result = await client().chat(hello);
    expect(calls[0].url).toBe(`${BASE}/v1/chat/completions`);
    expect(calls[0].headers).toEqual({ 'Content-Type': 'application/json' });
    expect(calls[0].body).toEqual({ model: 'auto', messages: hello.messages });
    expect(result).toEqual({ content: 'yo', model: 'real-model', finishReason: 'stop' });
  });

  it('sends the key as a bearer header, never in the URL', async () => {
    const calls = stubFetch(answer('yo'));
    await client('rk_secret').chat({ ...hello, model: 'mistral', maxTokens: 300, temperature: 0 });
    expect(calls[0].headers.Authorization).toBe('Bearer rk_secret');
    expect(calls[0].url).not.toContain('key');
    expect(calls[0].body).toMatchObject({ model: 'auto', max_tokens: 300, temperature: 0 });
  });
});

describe('errors and retry', () => {
  it.each([
    [400, 'invalid_request', 1],
    [401, 'missing_api_key', 1],
    [401, 'invalid_api_key', 1],
    [403, 'origin_not_allowed', 1],
    [404, 'model_not_found', 1],
    [429, 'daily_cap_exceeded', 1],
    [429, 'image_cap_exceeded', 1],
    [429, 'rate_limited', 3],
    [502, 'upstream_auth_failed', 1],
    [502, 'timeout', 3],
    [503, 'no_eligible_driver', 1],
    [504, 'gateway', 3],
  ])('%i %s is tried %i time(s)', async (status, code, attempts) => {
    const calls = stubFetch(failure(status, code));
    const error = await client().chat(hello).catch((e) => e);
    expect(error).toBeInstanceOf(FlareApiError);
    expect(error).toMatchObject({ status, code, type: 't', message: `msg ${code}`, model: 'auto', attempts });
    expect(calls).toHaveLength(attempts);
  });

  it('retries a network failure', async () => {
    const calls = stubFetch(new TypeError('fetch failed'), answer('ok'));
    expect((await client().chat(hello)).content).toBe('ok');
    expect(calls).toHaveLength(2);
  });

  it('reports an HTML 502 page', async () => {
    stubFetch(new Response('<html>', { status: 502 }));
    await expect(client().chat(hello)).rejects.toMatchObject({ code: 'http_502', attempts: 3 });
  });

  it('waits as long as Retry-After says', async () => {
    vi.useFakeTimers();
    try {
      const calls = stubFetch(failure(429, 'rate_limited', { 'Retry-After': '7' }), answer('ok'));
      const slow = createRelayClient({ apiKey: () => null, retry: { baseDelayMs: 1, maxDelayMs: 7000 } });
      const promise = slow.chat(hello);
      await vi.advanceTimersByTimeAsync(6999);
      expect(calls).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);
      expect((await promise).content).toBe('ok');
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not retry when Retry-After is longer than the longest wait', async () => {
    const calls = stubFetch(failure(429, 'rate_limited', { 'Retry-After': '100000' }), answer('ok'));
    await expect(client().chat(hello)).rejects.toMatchObject({ retryAfterMs: 100000000, attempts: 1 });
    expect(calls).toHaveLength(1);
  });

  it('exposes Retry-After on the error', async () => {
    stubFetch(failure(429, 'rate_limited', { 'Retry-After': '2' }));
    await expect(client().chat(hello)).rejects.toMatchObject({ retryAfterMs: 2000 });
  });

  it('does not retry an empty answer and says why', async () => {
    const calls = stubFetch(answer('', 'length'));
    await expect(client().chat(hello)).rejects.toMatchObject({
      code: 'empty_response',
      message: expect.stringMatching(/finish_reason: length.*raise max tokens/),
    });
    expect(calls).toHaveLength(1);
  });

  it('rejects with AbortError and does not retry when aborted', async () => {
    const controller = new AbortController();
    let count = 0;
    vi.stubGlobal('fetch', (_url: string, init: RequestInit) => {
      count++;
      return new Promise((_resolve, reject) => {
        init.signal!.addEventListener('abort', () => reject(init.signal!.reason));
      });
    });
    const promise = client().chat(hello, { signal: controller.signal });
    controller.abort();
    await expect(promise).rejects.toMatchObject({ name: 'AbortError' });
    expect(count).toBe(1);
  });
});

describe('streaming', () => {
  const chunk = (content: string) => `data: ${JSON.stringify({ model: 'm', choices: [{ delta: { content } }] })}\n\n`;

  it('delivers deltas, skips [DONE] and keeps multi-byte text whole', async () => {
    const calls = stubFetch(
      sse(chunk('Grü'), chunk('ße'), 'data: {"choices":[],"usage":{"total_tokens":3}}\n\n', 'data: [DONE]\n\n')
    );
    const deltas: string[] = [];
    const result = await client().chatStream(hello, (d) => deltas.push(d));
    expect(deltas).toEqual(['Grü', 'ße']);
    expect(result).toMatchObject({ content: 'Grüße', model: 'm', usage: { total_tokens: 3 } });
    expect(calls[0].body.stream).toBe(true);
  });

  it('throws on an error event', async () => {
    stubFetch(sse(chunk('a'), 'data: {"error":{"code":"node_busy","message":"gone"}}\n\n'));
    await expect(client().chatStream(hello, () => {})).rejects.toMatchObject({ code: 'node_busy' });
  });

  it('throws when the stream stops without [DONE]', async () => {
    stubFetch(sse(chunk('a')));
    await expect(client().chatStream(hello, () => {})).rejects.toMatchObject({ code: 'stream_interrupted' });
  });

  it('parses an HTTP error on a streamed request', async () => {
    stubFetch(failure(404, 'model_not_found'));
    await expect(client().chatStream(hello, () => {})).rejects.toMatchObject({ code: 'model_not_found' });
  });
});

describe('engine calls, streamed', () => {
  const chunk = (content: string) => `data: ${JSON.stringify({ model: 'm', choices: [{ delta: { content } }] })}\n\n`;
  const keepAlive = ': keep-alive\n\n';
  const done = 'data: {"choices":[],"usage":{"total_tokens":3}}\n\ndata: [DONE]\n\n';
  const events = (...chunks: string[]) => sse(...chunks)();
  const stream = (...chunks: string[]) => () => {
    const response = events(...chunks);
    response.headers.set('content-type', 'text/event-stream');
    response.headers.set('x-broker-model', 'served');
    return response;
  };
  const run = (options: Record<string, unknown> = {}) =>
    executeModelQuery(
      { prompt: 'hi' },
      // One ask: these are the retries of one request; recovery has its own tests.
      createContext({ apiKey: 'rk_test', retry, recovery: { maxAttempts: 1 }, ...options })
    );

  it('asks for a stream, so a slow answer is not cut off at the gateway', async () => {
    const calls = stubFetch(stream(keepAlive, keepAlive, chunk('slow '), chunk('answer'), done));
    await expect(run()).resolves.toBe('slow answer');
    expect(calls[0].body).toMatchObject({ stream: true, stream_options: { include_usage: true } });
  });

  it('asks again when the stream breaks, and returns only the complete answer', async () => {
    const calls = stubFetch(
      stream(chunk('half ')),
      stream(chunk('a'), 'data: {"error":{"code":"upstream_5xx","message":"gone"}}\n\n'),
      stream(chunk('whole'), done)
    );
    await expect(run()).resolves.toBe('whole');
    expect(calls).toHaveLength(3);
  });

  it('gives up after the attempts of the retry policy', async () => {
    const calls = stubFetch(stream(chunk('half ')));
    await expect(run()).rejects.toMatchObject({ code: 'stream_interrupted', attempts: 3 });
    expect(calls).toHaveLength(3);
  });

  it('retries a connection that drops while the answer arrives', async () => {
    const dropped = () =>
      new Response(new ReadableStream({ pull: (c) => c.error(new TypeError('network error')) }), {
        headers: { 'content-type': 'text/event-stream' },
      });
    const calls = stubFetch(dropped, stream(chunk('ok'), done));
    await expect(run()).resolves.toBe('ok');
    expect(calls).toHaveLength(2);
  });

  it('does not ask again after an error that would repeat', async () => {
    const calls = stubFetch(stream('data: {"error":{"code":"upstream_4xx","message":"no"}}\n\n'));
    await expect(run()).rejects.toMatchObject({ code: 'upstream_4xx' });
    expect(calls).toHaveLength(1);
  });

  it('gives up on a stream that falls silent', async () => {
    vi.useFakeTimers();
    try {
      const silent = () =>
        new Response(new ReadableStream({ start() {} }), { headers: { 'content-type': 'text/event-stream' } });
      stubFetch(silent);
      const failed = expect(run({ retry: { ...retry, attempts: 1 } })).rejects.toMatchObject({ code: 'timeout' });
      await vi.advanceTimersByTimeAsync(apiConfig.relay.timeout + 1000);
      await failed;
    } finally {
      vi.useRealTimers();
    }
  });

  it('still reads an answer sent as one JSON body', async () => {
    stubFetch(json({ model: 'm', choices: [{ message: { content: 'plain' }, finish_reason: 'stop' }] }, 200, { 'content-type': 'application/json' }));
    await expect(run()).resolves.toBe('plain');
  });
});

describe('model lists', () => {
  it('asks for full detail, puts aliases first and caches', async () => {
    const calls = stubFetch(
      json({ data: [{ id: 'glm-5.3', owned_by: 'synthetic', context_window: 1000 }, { id: 'auto', owned_by: 'relay' }] })
    );
    const relay = client('rk_a');
    const models = await relay.listModels();
    await relay.listModels();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ url: `${BASE}/v1/models?detail=full`, method: 'GET' });
    expect(calls[0].headers).toEqual({ Authorization: 'Bearer rk_a' });
    expect(models.map((m) => [m.id, m.ownedBy, m.isAlias, m.contextWindow])).toEqual([
      ['auto', 'relay', true, undefined],
      ['glm-5.3', 'synthetic', false, 1000],
    ]);
  });

  it('parses media models', async () => {
    stubFetch(json({ data: [{ id: 'k', owned_by: 'colab', modality: 'audio', endpoints: ['/v1/audio'], params: { speed: { max: 10 } }, commercial_ok: true }] }));
    expect(await client().listMediaModels()).toMatchObject([
      { id: 'k', modality: 'audio', endpoints: ['/v1/audio'], params: { speed: { max: 10 } }, commercialOk: true },
    ]);
  });
});

describe('media jobs', () => {
  const started = json({ id: 'mj_1', status: 'queued', poll_url: '/v1/media/jobs/mj_1' }, 202);
  const fast = { intervalMs: 1, maxIntervalMs: 1 };

  it('starts, polls until done and downloads with the same auth', async () => {
    const calls = stubFetch(
      started,
      json({ id: 'mj_1', status: 'running' }),
      json({ id: 'mj_1', status: 'succeeded', artifacts: [{ id: 'art_1', mime: 'image/png' }] }),
      new Response('PNG', { headers: { 'Content-Type': 'image/png' } })
    );
    const relay = client('rk_a');
    const handle = await relay.startJob('image', { prompt: 'a fox', width: 512 });
    const seen: string[] = [];
    const job = await relay.waitForJob(handle, { ...fast, onProgress: (j) => seen.push(j.status) });
    const blob = await relay.fetchArtifact(job.artifacts![0].id);
    expect(await blob.text()).toBe('PNG');
    expect(seen).toEqual(['running', 'succeeded']);
    expect(calls.map((c) => `${c.method} ${c.url.slice(BASE.length)}`)).toEqual([
      'POST /v1/image',
      'GET /v1/media/jobs/mj_1',
      'GET /v1/media/jobs/mj_1',
      'GET /v1/media/artifacts/art_1',
    ]);
    expect(calls[0].body).toEqual({ prompt: 'a fox', width: 512 });
    expect(calls.every((c) => c.headers.Authorization === 'Bearer rk_a')).toBe(true);
  });

  it('never starts a job twice after a gateway error', async () => {
    const calls = stubFetch(failure(502, 'timeout'));
    await expect(client().startJob('audio', { prompt: 'x' })).rejects.toMatchObject({ status: 502 });
    expect(calls).toHaveLength(1);
  });

  it('does not follow a poll_url to another host', async () => {
    stubFetch(json({ id: 'mj_1', poll_url: '//evil.example/x' }, 202));
    expect((await client().startJob('image', { prompt: 'x' })).pollUrl).toBe('/v1/media/jobs/mj_1');
  });

  it('throws the job error when a job fails', async () => {
    stubFetch(started, json({ id: 'mj_1', status: 'failed', error: { code: 'BUDGET_CAP', message: 'used up' } }));
    const relay = client();
    const handle = await relay.startJob('image', { prompt: 'x' });
    await expect(relay.waitForJob(handle, fast)).rejects.toMatchObject({ code: 'BUDGET_CAP', message: 'used up' });
  });

  it('stops at once when the daily allowance is used up', async () => {
    const calls = stubFetch(
      json({ id: 'mj_1', status: 'queued', attempt_errors: [{ code: 'QUOTA_EXHAUSTED', message: 'used up' }] }),
      json({ id: 'mj_1', status: 'cancelled' })
    );
    const handle = { id: 'mj_1', pollUrl: '/v1/media/jobs/mj_1', status: 'queued' };
    await expect(client().waitForJob(handle, fast)).rejects.toMatchObject({ code: 'QUOTA_EXHAUSTED' });
    await vi.waitFor(() => expect(calls.at(-1)).toMatchObject({ method: 'POST', url: `${BASE}/v1/media/jobs/mj_1/cancel` }));
  });

  it('times out and cancels the job on the relay', async () => {
    const calls = stubFetch(json({ id: 'mj_1', status: 'queued' }), json({ id: 'mj_1', status: 'cancelled' }));
    const handle = { id: 'mj_1', pollUrl: '/v1/media/jobs/mj_1', status: 'queued' };
    await expect(client().waitForJob(handle, { ...fast, timeoutMs: 0 })).rejects.toMatchObject({ code: 'job_timeout' });
    await vi.waitFor(() => expect(calls.at(-1)).toMatchObject({ method: 'POST', url: `${BASE}/v1/media/jobs/mj_1/cancel` }));
  });

  it('cancels the job on the relay when aborted', async () => {
    const calls = stubFetch(json({ id: 'mj_1', status: 'running' }));
    const controller = new AbortController();
    const handle = { id: 'mj_1', pollUrl: '/v1/media/jobs/mj_1', status: 'queued' };
    const promise = client().waitForJob(handle, { ...fast, signal: controller.signal, onProgress: () => controller.abort() });
    await expect(promise).rejects.toMatchObject({ name: 'AbortError' });
    await vi.waitFor(() => expect(calls.at(-1)).toMatchObject({ method: 'POST', url: `${BASE}/v1/media/jobs/mj_1/cancel` }));
  });

  it('treats cancelling a finished job as success', async () => {
    stubFetch(failure(409, 'job_not_cancellable'));
    await expect(client().cancelJob('mj_1')).resolves.toBeUndefined();
  });
});

describe('browser key', () => {
  let store: Map<string, string>;
  let replaced: string[];

  function page(hash: string) {
    vi.stubGlobal('location', { pathname: '/p/', search: '?q=1', hash });
  }

  beforeEach(() => {
    store = new Map();
    replaced = [];
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    });
    vi.stubGlobal('history', { state: null, replaceState: (_s: unknown, _t: string, url: string) => replaced.push(url) });
    page('');
    clearStoredApiKey();
  });

  it('saves a hash key and strips only that parameter', () => {
    page('#flow=abc%3D&api_key=rk_hash&x');
    consumeApiKeyFromHash();
    expect(store.get(RELAY_KEY_STORAGE)).toBe('rk_hash');
    expect(replaced).toEqual(['/p/?q=1#flow=abc%3D&x']);
  });

  it('never stores or sends a non-relay key', () => {
    store.set('flareApiKey', 'sk_old');
    store.set(RELAY_KEY_STORAGE, 'sk_old');
    page('#api_key=pk_other');
    consumeApiKeyFromHash();
    expect(getStoredApiKey()).toBeNull();
    expect(storeApiKey('sk_nope')).toBe(false);
    expect(replaced).toEqual(['/p/?q=1']);
  });

  it('prefers the hash key over the saved one, then falls back to keyless', async () => {
    store.set(RELAY_KEY_STORAGE, 'rk_saved');
    page('#api_key=rk_new');
    const calls = stubFetch(answer('ok'));
    const relay = createBrowserRelayClient({ retry });
    await relay.chat(hello);
    expect(calls[0].headers.Authorization).toBe('Bearer rk_new');
    clearStoredApiKey();
    await relay.chat(hello);
    expect(calls[1].headers).not.toHaveProperty('Authorization');
  });
});
