/** Regressions from the second audit: operation model, cache stages and majority counting. Nothing leaves the process. */
import { describe, it, expect } from 'vitest';
import { createContext, createMemoryCache, executeFlareCommand, type HttpClient, type HttpResponse, type RunOptions } from '../index.js';

interface Body {
  model: string;
  messages: { content: string }[];
}

const ok = (content: string, model: string): HttpResponse => ({
  status: 200,
  headers: { 'x-broker-model': model },
  data: { choices: [{ message: { content }, finish_reason: 'stop' }] },
});
const prompt = (b: Body) => b.messages.at(-1)!.content;

function relay(reply: (body: Body) => HttpResponse | Promise<HttpResponse>, options: RunOptions = {}) {
  const calls: Body[] = [];
  const httpClient: HttpClient = {
    get: async () => {
      throw new Error('unexpected GET');
    },
    async post(_url, body, request) {
      calls.push(body as unknown as Body);
      return Promise.race([
        reply(body as unknown as Body),
        new Promise<never>((_, reject) => request?.signal?.addEventListener('abort', () => reject(request.signal!.reason))),
      ]);
    },
  };
  const retry = { attempts: 1, baseDelayMs: 1, maxDelayMs: 5 };
  return { context: createContext({ apiKey: 'rk_test', httpClient, retry, ...options }), calls };
}

describe('the model of an operation', () => {
  it('is the first listed model that answered itself, not one a stand-in answered for', async () => {
    const { context, calls } = relay((b) => ok(b.model === 'dead' ? '' : `by ${b.model}`, b.model), {
      recovery: { fallbackModels: ['auto:fast'] },
    });
    const run = await executeFlareCommand('{ flare model:dead,b,c diff `Q` }', context);
    expect(run.operations[0]).toMatchObject({ outcome: 'applied', model: 'b', answeredBy: 'b' });
    const operation = calls.filter((c) => prompt(c).startsWith('Please analyze'));
    expect(operation.map((c) => c.model)).toEqual(['b']);
  });

  it('is the stand-in when stand-ins wrote every answer', async () => {
    const { context, calls } = relay((b) => ok(b.model.startsWith('dead') ? '' : 'fine', b.model), {
      recovery: { fallbackModels: ['x', 'y'] },
    });
    const run = await executeFlareCommand('{ flare model:dead1,dead2 diff `Q` }', context);
    expect(['x', 'y']).toContain(run.operations[0].model);
    expect(calls.filter((c) => prompt(c).startsWith('Please analyze'))).toHaveLength(1);
  });
});

describe('the cache under escalation', () => {
  it('does not hand the first answers to the listed models', async () => {
    const { context, calls } = relay((b) => {
      if (prompt(b).includes('Answer:\n')) return ok('NO', b.model);
      return ok(`${b.model} ${calls.filter((c) => c.model === b.model).length}`, b.model);
    }, { cache: createMemoryCache() });
    const command = '{ flare first:a check:j model:big,a `Q` }';
    const run = await executeFlareCommand(command, context);
    expect(run.escalation).toMatchObject({ escalated: true, reason: 'rejected' });
    expect(run.modelResponses.map((r) => r.cached ?? false)).toEqual([false, false]);
    expect(run.modelResponses[1].response).not.toBe(run.escalation!.responses[0].response);
    // Each stage still reuses its own answers.
    const again = await executeFlareCommand(command, context);
    expect(again.escalation!.responses[0].cached).toBe(true);
    expect(again.modelResponses.map((r) => r.response)).toEqual(run.modelResponses.map((r) => r.response));
  });
});

describe('majority', () => {
  it('has nothing to count after a vote or another majority', async () => {
    const { context } = relay((b) => ok('yes', b.model));
    for (const command of ['{ flare model:a,b,c majority majority `Q` }', '{ flare model:a,b,c strict vote majority `Q` }']) {
      const run = await executeFlareCommand(command, context);
      expect(run.operations[1]).toMatchObject({ operation: 'majority', outcome: 'skipped' });
      expect(run.status).toBe('ok');
    }
  });

  it('counts one stand-in once, and waits for the model that is left', async () => {
    const { context } = relay(
      async (b) => {
        if (b.model === 'slow') {
          await new Promise((resolve) => setTimeout(resolve, 30));
          return ok('no', b.model);
        }
        return ok(b.model === 'auto:fast' ? 'yes' : '', b.model);
      },
      { recovery: { fallbackModels: ['auto:fast'] } }
    );
    const run = await executeFlareCommand('{ flare model:a,b,slow majority `Q` }', context);
    expect(run.modelResponses[2]).toMatchObject({ success: true, response: 'no' });
    expect(run.operations[0]).toMatchObject({ outcome: 'fallback', votes: { count: 1, of: 3 } });
    expect(run.operations[0].error).toContain('count once');
    expect(run.status).toBe('degraded');
  });

  it('counts no vote for answers of which nothing is left', async () => {
    const answers: Record<string, string> = { a: '...', b: '***', c: 'yes' };
    const { context } = relay((b) => ok(answers[b.model], b.model));
    const run = await executeFlareCommand('{ flare model:a,b,c majority `Q` }', context);
    expect(run.operations[0]).toMatchObject({ outcome: 'fallback', votes: { count: 1, of: 3 } });
    expect(run.result).toBe('yes');
    const first = await executeFlareCommand('{ flare first:a,b model:c `Q` }', context);
    expect(first.escalation).toMatchObject({ escalated: true, reason: 'disagreed' });
  });
});

describe('filter before majority', () => {
  it('keeps the repeats that majority has to count', async () => {
    const same = 'The same long enough answer here.';
    const { context } = relay((b) => ok(b.model === 'c' ? 'Something else entirely, and long.' : same, b.model));
    const run = await executeFlareCommand('{ flare model:a,b,c filter majority `Q` }', context);
    expect(run.operations.map((o) => o.outcome)).toEqual(['applied', 'applied']);
    expect(run.result).toBe(same);
  });
});
