import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { executeFlareCommand } from '../core/executeFlareCommand.js';
import { createContext } from '../config/context.js';
import type { FlareContext } from '../config/context.js';
import type { HttpResponse } from '../transport/types.js';
import { createProviderConfig } from '../relay/provider.js';

const noGet = async (): Promise<HttpResponse> => {
  throw new Error('unexpected GET');
};

function mockContext(responses: string[]): FlareContext {
  let callIndex = 0;
  return {
    httpClient: {
      get: noGet,
      async post(): Promise<HttpResponse> {
        const content = responses[callIndex] ?? responses[responses.length - 1];
        callIndex++;
        return { status: 200, data: { choices: [{ message: { content } }] } };
      },
    },
    provider: createProviderConfig({ apiKey: 'rk_test' }),
  };
}

describe('executeFlareCommand (integration)', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it('executes a simple single-model command', async () => {
    const ctx = mockContext(['Hello from mistral']);
    const { result, modelResponses } = await executeFlareCommand(
      '{ flare model:mistral `Say hello` }',
      ctx
    );
    expect(result).toBe('Hello from mistral');
    expect(modelResponses).toHaveLength(1);
    expect(modelResponses[0].success).toBe(true);
  });

  it('executes multi-model with vote post-processing', async () => {
    // First two calls are model queries, third is voting
    const ctx = mockContext(['Response A', 'Response B', 'Response B']);
    const { result } = await executeFlareCommand(
      '{ flare model:mistral,openai vote `Test` }',
      ctx
    );
    expect(result).toBe('Response B');
  });

  it('executes with comb post-processing', async () => {
    const ctx = mockContext(['Alpha', 'Beta']);
    const { result } = await executeFlareCommand(
      '{ flare model:a,b comb `Test` }',
      ctx
    );
    expect(result).toContain('Alpha');
    expect(result).toContain('Beta');
  });

  it('throws on all models failing', async () => {
    const ctx: FlareContext = {
      httpClient: {
        get: noGet,
        async post(): Promise<HttpResponse> {
          return { status: 400, data: { error: { message: 'nope' } } };
        },
      },
      provider: createProviderConfig(),
    };

    await expect(
      executeFlareCommand('{ flare model:bad `Test` }', ctx)
    ).rejects.toMatchObject({ name: 'FlareApiError', status: 400, message: expect.stringContaining('All models failed') });
  });

  it('returns every answer when there is no reducing operation', async () => {
    const ctx = mockContext(['Alpha', 'Beta']);
    const { result } = await executeFlareCommand('{ flare model:a,b `Test` }', ctx);
    expect(result).toContain('Alpha');
    expect(result).toContain('Beta');
  });

  /** Answers by requested model; an unlisted model fails with 400. */
  function byModel(answers: Record<string, string>): FlareContext {
    return {
      httpClient: {
        get: noGet,
        async post(_url: string, body: unknown): Promise<HttpResponse> {
          const { model } = body as { model: string };
          if (!(model in answers)) {
            return { status: 400, data: { error: { code: 'model_not_found', message: 'no such model' } } };
          }
          return {
            status: 200,
            headers: { 'x-broker-model': `${model}@host` },
            data: { choices: [{ message: { content: answers[model] } }], usage: { total_tokens: 7 } },
          };
        },
      },
      provider: createProviderConfig({ apiKey: 'rk_test' }),
    };
  }

  it('reports which models answered and which failed', async () => {
    const { modelResponses, operations } = await executeFlareCommand(
      '{ flare model:a,typo `Test` }',
      byModel({ a: 'Alpha' })
    );
    expect(modelResponses[0]).toMatchObject({
      model: 'a', success: true, response: 'Alpha', answeredBy: 'a@host', usage: { total_tokens: 7 },
    });
    expect(modelResponses[1]).toMatchObject({ model: 'typo', success: false, errorCode: 'model_not_found', status: 400 });
    expect(operations).toEqual([]);
  });

  it.each(['vote', 'sum', 'diff', 'exp'])('reports that %s fell back when its model fails', async (operation) => {
    const { result, operations } = await executeFlareCommand(
      `{ flare model:a,b ${operation}:typo \`Test\` }`,
      byModel({ a: 'Alpha', b: 'Beta' })
    );
    expect(result).toContain('Alpha');
    expect(operations).toEqual([
      expect.objectContaining({
        operation, outcome: 'fallback', model: 'typo', errorCode: 'model_not_found', status: 400,
        error: expect.stringContaining('no such model'),
      }),
    ]);
  });

  it('reports applied and skipped operations in order, with the model used', async () => {
    const { operations } = await executeFlareCommand(
      '{ flare model:a,b filter comb vote:judge sum diff exp `Test` }',
      byModel({ a: 'Alpha', b: 'Beta', judge: 'Best' })
    );
    expect(operations.map((o) => [o.operation, o.outcome])).toEqual([
      ['filter', 'applied'],
      ['comb', 'applied'],
      ['vote', 'skipped'],
      ['sum', 'skipped'],
      ['diff', 'skipped'],
      ['exp', 'applied'],
    ]);
    expect(operations[5]).toMatchObject({ model: 'a', answeredBy: 'a@host', usage: { total_tokens: 7 } });

    const voted = await executeFlareCommand(
      '{ flare model:a,b vote:judge `Test` }',
      byModel({ a: 'Alpha', b: 'Beta', judge: '2' })
    );
    expect(voted.result).toBe('Beta');
    expect(voted.operations).toEqual([
      {
        operation: 'vote', outcome: 'applied', model: 'judge', answeredBy: 'judge@host', usage: { total_tokens: 7 },
        choice: { candidate: 1, modelIndex: 1, model: 'b', answeredBy: 'b@host' },
      },
    ]);
  });

  it('throws on invalid syntax', async () => {
    const ctx = mockContext(['x']);
    await expect(
      executeFlareCommand('not a valid command', ctx)
    ).rejects.toThrow(/syntax/i);
  });

  it('handles temperature parameter', async () => {
    const postFn = vi.fn().mockResolvedValue({
      status: 200,
      data: { choices: [{ message: { content: 'ok' } }] },
    });
    const ctx: FlareContext = { httpClient: { post: postFn, get: noGet }, provider: createProviderConfig() };

    await executeFlareCommand('{ flare model:mistral temp:0.3 `Test` }', ctx);
    const body = postFn.mock.calls[0][1];
    expect(body.temperature).toBe(0.3);
  });
});

describe('createContext', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('is keyless by default and targets the relay', () => {
    vi.stubEnv('RELAY_API_KEY', '');
    vi.stubEnv('RELAY_BASE_URL', '');
    const { provider } = createContext();
    expect(provider.authHeaders()).toEqual({});
    expect(provider.baseUrl).toBe('https://llm.endemicmedia.com');
    expect(provider.defaultModel).toBe('auto');
  });

  it('uses a provided API key over the environment', () => {
    vi.stubEnv('RELAY_API_KEY', 'rk_env');
    const { provider } = createContext({ apiKey: 'rk_mine' });
    expect(provider.authHeaders()).toEqual({ Authorization: 'Bearer rk_mine' });
  });

  it('reads RELAY_API_KEY and RELAY_BASE_URL', () => {
    vi.stubEnv('RELAY_API_KEY', 'rk_env');
    vi.stubEnv('RELAY_BASE_URL', 'http://localhost:9999/');
    const { provider } = createContext();
    expect(provider.authHeaders()).toEqual({ Authorization: 'Bearer rk_env' });
    expect(provider.baseUrl).toBe('http://localhost:9999');
  });

  it('stays keyless when a key resolver finds nothing', () => {
    vi.stubEnv('RELAY_API_KEY', 'rk_env');
    expect(createContext({ apiKey: () => null }).provider.authHeaders()).toEqual({});
  });
});
