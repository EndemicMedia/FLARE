import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { executeModelQuery } from '../models/executeQuery.js';
import { queryMultipleModels } from '../models/queryMultiple.js';
import type { FlareContext } from '../config/context.js';
import type { HttpClient, HttpResponse } from '../transport/types.js';
import { createProviderConfig } from '../relay/provider.js';

function mockContext(httpClient: HttpClient): FlareContext {
  return { httpClient, provider: createProviderConfig({ apiKey: 'rk_test' }) };
}

const noGet = async (): Promise<HttpResponse> => {
  throw new Error('unexpected GET');
};

function mockHttp(responses: Array<{ status: number; data: unknown }>): HttpClient {
  let callIndex = 0;
  return {
    get: noGet,
    async post(): Promise<HttpResponse> {
      const resp = responses[callIndex] ?? responses[responses.length - 1];
      callIndex++;
      return resp;
    },
  };
}

function successResponse(content: string) {
  return { status: 200, data: { choices: [{ message: { content } }] } };
}

describe('executeModelQuery', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('returns trimmed content on success', async () => {
    const ctx = mockContext(mockHttp([successResponse('  Hello  ')]));
    const result = await executeModelQuery({ prompt: 'hi', modelName: 'mistral' }, ctx);
    expect(result).toBe('Hello');
  });

  it('rejects empty prompt', async () => {
    const ctx = mockContext(mockHttp([successResponse('x')]));
    await expect(executeModelQuery({ prompt: '   ' }, ctx)).rejects.toThrow(/empty/i);
  });

  it('does not retry on 4xx (except 429)', async () => {
    const http = mockHttp([{ status: 400, data: { error: { message: 'Bad request' } } }]);
    const postSpy = vi.spyOn(http, 'post');
    const ctx = mockContext(http);

    const assertion = expect(executeModelQuery({ prompt: 'hi' }, ctx)).rejects.toThrow(/Bad request/);
    await vi.runAllTimersAsync();
    await assertion;
    expect(postSpy).toHaveBeenCalledTimes(1);
  });

  it('retries on 429 and succeeds', async () => {
    const http = mockHttp([
      { status: 429, data: {} },
      successResponse('ok'),
    ]);
    const ctx = mockContext(http);

    const promise = executeModelQuery({ prompt: 'hi' }, ctx);
    await vi.runAllTimersAsync();
    await expect(promise).resolves.toBe('ok');
  });

  it('retries on 502 and 504', async () => {
    const http = mockHttp([
      { status: 502, data: {} },
      { status: 504, data: {} },
      successResponse('finally'),
    ]);
    const ctx = mockContext(http);

    const promise = executeModelQuery({ prompt: 'hi' }, ctx);
    await vi.runAllTimersAsync();
    await expect(promise).resolves.toBe('finally');
  });

  it('throws after exhausting retries', async () => {
    const http = mockHttp([{ status: 502, data: {} }]);
    const ctx = mockContext(http);

    const assertion = expect(executeModelQuery({ prompt: 'hi' }, ctx)).rejects.toThrow(/after 3 attempts/);
    await vi.runAllTimersAsync();
    await assertion;
  });

  it('throws on malformed response without retrying', async () => {
    const http = mockHttp([{ status: 200, data: { unexpected: true } }]);
    const postSpy = vi.spyOn(http, 'post');
    const ctx = { ...mockContext(http), recovery: { maxAttempts: 1 } };

    await expect(executeModelQuery({ prompt: 'hi' }, ctx)).rejects.toThrow(/invalid response/i);
    expect(postSpy).toHaveBeenCalledTimes(1);
  });

  it('sends temperature for every model and maps legacy ids to auto', async () => {
    const postFn = vi.fn().mockResolvedValue(successResponse('x'));
    const ctx = mockContext({ post: postFn, get: noGet });

    await executeModelQuery({ prompt: 'hi', modelName: 'openai', temp: 0.9 }, ctx);
    expect(postFn.mock.calls[0][1]).toMatchObject({ model: 'auto', temperature: 0.9 });
  });

  it('keeps relay model ids and a temperature of 0', async () => {
    const postFn = vi.fn().mockResolvedValue(successResponse('x'));
    const ctx = mockContext({ post: postFn, get: noGet });

    await executeModelQuery({ prompt: 'hi', modelName: 'glm-5.3@synthetic', temp: 0 }, ctx);
    expect(postFn.mock.calls[0][1]).toMatchObject({ model: 'glm-5.3@synthetic', temperature: 0 });
  });
});

describe('queryMultipleModels', () => {
  it('queries all models in parallel', async () => {
    const postFn = vi.fn()
      .mockResolvedValueOnce(successResponse('response1'))
      .mockResolvedValueOnce(successResponse('response2'));
    const ctx = mockContext({ post: postFn, get: noGet });

    const results = await queryMultipleModels(['mistral', 'openai'], 'test', 0.7, ctx);
    expect(results).toHaveLength(2);
    expect(results[0].success).toBe(true);
    expect(results[0].response).toBe('response1');
    expect(results[1].success).toBe(true);
    expect(results[1].response).toBe('response2');
  });

  it('captures failures per-model without crashing', async () => {
    const postFn = vi.fn()
      .mockResolvedValueOnce(successResponse('ok'))
      .mockResolvedValueOnce({ status: 400, data: { error: { message: 'fail' } } });
    const ctx = mockContext({ post: postFn, get: noGet });

    const results = await queryMultipleModels(['a', 'b'], 'test', 0.7, ctx);
    expect(results[0].success).toBe(true);
    expect(results[1].success).toBe(false);
    expect(results[1].error).toContain('fail');
  });
});
