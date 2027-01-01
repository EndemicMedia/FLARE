import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { generateImage, clampDimension } from '../../../engine/imageGeneration';
import { clearApiKey } from '../../../engine/apiKey';
import { mockHttp, failure, type Call } from './mockHttp';

const BASE = 'https://llm.endemicmedia.com';
const FLUX = 'workers-ai/@cf/black-forest-labs/flux-1-schnell';
const mediaModels = { data: [{ id: FLUX, modality: 'image', endpoints: ['/v1/image'], params: { prompt: {}, steps: {} } }] };

const sized = {
  data: [...mediaModels.data, { id: 'gpu', modality: 'image', endpoints: ['/v1/image'], params: { width: {}, height: {}, seed: {} } }],
};

function relay(status: 'succeeded' | 'failed' = 'succeeded', models: object = mediaModels) {
  return mockHttp((call: Call) => {
    if (call.url === `${BASE}/v1/media/models`) return { status: 200, data: models };
    if (call.url === `${BASE}/v1/image`) return { status: 202, data: { id: 'mj_1', poll_url: '/v1/media/jobs/mj_1' } };
    if (call.url === `${BASE}/v1/media/jobs/mj_1`) {
      return {
        status: 200,
        data:
          status === 'succeeded'
            ? { id: 'mj_1', status, artifacts: [{ id: 'art_1' }] }
            : { id: 'mj_1', status, error: { code: 'INTERRUPTED', message: 'server restarted' } },
      };
    }
    if (call.url === `${BASE}/v1/media/artifacts/art_1`) return { status: 200, data: new Blob(['png']) };
    return failure(404, 'not_found');
  });
}

describe('generateImage', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    clearApiKey();
    URL.createObjectURL = vi.fn(() => 'blob:image');
  });
  afterEach(() => vi.useRealTimers());

  it('starts a job, polls it and downloads the artifact without a key', async () => {
    const { client, calls } = relay('succeeded', sized);
    const url = generateImage({ prompt: ' a cat ', model: 'auto', width: 1000, height: 5000, seed: 4 }, { httpClient: client });
    await vi.runAllTimersAsync();

    await expect(url).resolves.toBe('blob:image');
    expect(calls.map((c) => c.url)).toEqual([
      `${BASE}/v1/media/models`,
      `${BASE}/v1/image`,
      `${BASE}/v1/media/jobs/mj_1`,
      `${BASE}/v1/media/artifacts/art_1`,
    ]);
    expect(calls[1].body).toEqual({ prompt: 'a cat', model: 'auto', width: 1008, height: 2048, seed: 4 });
    expect(calls.every((c) => !('Authorization' in c.headers))).toBe(true);
  });

  it('defaults to the fast model, also for old model names, and omits size and seed', async () => {
    for (const model of [undefined, 'flux']) {
      const { client, calls } = relay();
      const url = generateImage({ prompt: 'x', model, width: 1280, height: 720, seed: 1 }, { httpClient: client });
      await vi.runAllTimersAsync();
      await url;
      expect(calls.find((c) => c.url === `${BASE}/v1/image`)?.body).toEqual({ prompt: 'x', model: FLUX });
    }
  });

  it('uses auto when the default model is not offered or the prompt is too long for it', async () => {
    const limited = { ...mediaModels.data[0], params: { prompt: { max_length: 5 } } };
    for (const [data, settings] of [
      [[], { width: 1024, height: 1024 }],
      [[limited], {}],
    ] as const) {
      const { client, calls } = mockHttp((call: Call) => {
        if (call.url === `${BASE}/v1/media/models`) return { status: 200, data: { data } };
        if (call.url === `${BASE}/v1/image`) return { status: 202, data: { id: 'mj_1' } };
        if (call.url === `${BASE}/v1/media/jobs/mj_1`)
          return { status: 200, data: { id: 'mj_1', status: 'succeeded', artifacts: [{ id: 'art_1' }] } };
        return { status: 200, data: new Blob(['x']) };
      });
      const url = generateImage({ prompt: 'a long prompt' }, { httpClient: client });
      await vi.runAllTimersAsync();
      await url;
      expect(calls.find((c) => c.url === `${BASE}/v1/image`)?.body).toEqual({ prompt: 'a long prompt', model: 'auto', ...settings });
    }
  });

  it('sends a negative seed as 0', async () => {
    const { client, calls } = relay('succeeded', sized);
    const url = generateImage({ prompt: 'x', model: 'auto', seed: -3 }, { httpClient: client });
    await vi.runAllTimersAsync();
    await url;
    expect(calls[1].body).toMatchObject({ seed: 0 });
  });

  it('sends only the settings the chosen model takes', async () => {
    const { client, calls } = mockHttp((call: Call) => {
      if (call.url === `${BASE}/v1/media/models`)
        return { status: 200, data: { data: [{ id: 'steps-only', modality: 'image', params: { prompt: {}, steps: {} } }] } };
      if (call.url === `${BASE}/v1/image`) return { status: 202, data: { id: 'mj_1' } };
      if (call.url === `${BASE}/v1/media/jobs/mj_1`)
        return { status: 200, data: { id: 'mj_1', status: 'succeeded', artifacts: [{ id: 'art_1' }] } };
      return { status: 200, data: new Blob(['jpg']) };
    });
    const url = generateImage({ prompt: 'x', model: 'steps-only', width: 512, height: 512, seed: 2 }, { httpClient: client });
    await vi.runAllTimersAsync();
    await url;
    expect(calls.find((c) => c.url === `${BASE}/v1/image`)?.body).toEqual({ prompt: 'x', model: 'steps-only' });
  });

  it('repeats an auto request without settings that the routed model refuses, and only then', async () => {
    for (const [model, code, requests] of [
      ['auto', 'invalid_param', 2],
      ['auto', 'bad_request', 1],
      ['gpu', 'invalid_param', 1],
    ] as const) {
      const normal = relay('succeeded', sized);
      const { client, calls } = mockHttp((call: Call) =>
        call.url === `${BASE}/v1/image` && 'width' in (call.body as object)
          ? failure(400, code)
          : normal.client[call.method === 'GET' ? 'get' : 'post'](call.url, call.body as never)
      );
      const outcome = generateImage({ prompt: 'x', model }, { httpClient: client }).then(() => 'image', () => 'error');
      await vi.runAllTimersAsync();
      expect(await outcome).toBe(requests === 2 ? 'image' : 'error');
      const sent = calls.filter((c) => c.url === `${BASE}/v1/image`);
      expect(sent).toHaveLength(requests);
      if (requests === 2) expect(sent[1].body).toEqual({ prompt: 'x', model: 'auto' });
    }
  });

  it('runs auto without the model list', async () => {
    const normal = relay();
    const { client } = mockHttp((call: Call) =>
      call.url.endsWith('/media/models')
        ? failure(403, 'forbidden')
        : normal.client[call.method === 'GET' ? 'get' : 'post'](call.url, call.body as never)
    );
    const url = generateImage({ prompt: 'x', model: 'auto' }, { httpClient: client });
    await vi.runAllTimersAsync();
    await expect(url).resolves.toBe('blob:image');
  });

  it('reports the job error', async () => {
    const { client } = relay('failed');
    const assertion = expect(generateImage({ prompt: 'x' }, { httpClient: client })).rejects.toThrow('server restarted');
    await vi.runAllTimersAsync();
    await assertion;
  });

  it('cancels the job on the relay when aborted', async () => {
    const { client, calls } = relay();
    const controller = new AbortController();
    const assertion = expect(
      generateImage({ prompt: 'x', model: 'auto' }, { httpClient: client, signal: controller.signal })
    ).rejects.toMatchObject({ name: 'AbortError' });
    await vi.advanceTimersByTimeAsync(0);
    controller.abort();
    await assertion;
    expect(calls.map((c) => c.url)).toContain(`${BASE}/v1/media/jobs/mj_1/cancel`);
  });

  it('rejects an empty prompt without a request', async () => {
    const { client, calls } = relay();
    await expect(generateImage({ prompt: '   ' }, { httpClient: client })).rejects.toThrow(/prompt/i);
    expect(calls).toHaveLength(0);
  });

  it('clamps sizes to multiples of 16', () => {
    expect([clampDimension(1), clampDimension(1080), clampDimension(undefined)]).toEqual([64, 1088, 1024]);
  });
});

describe('model parameters', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    clearApiKey();
    URL.createObjectURL = vi.fn(() => 'blob:image');
  });
  afterEach(() => vi.useRealTimers());

  it('sends those the chosen model lists, and no others', async () => {
    for (const [model, expected] of [
      [FLUX, { prompt: 'x', model: FLUX, steps: 6 }],
      ['auto', { prompt: 'x', model: 'auto' }],
    ] as const) {
      const { client, calls } = relay();
      const url = generateImage({ prompt: 'x', model, params: { steps: 6, format: 'webp' } }, { httpClient: client });
      await vi.runAllTimersAsync();
      await url;
      expect(calls.find((c) => c.url === `${BASE}/v1/image`)?.body).toEqual(expected);
    }
  });
});
