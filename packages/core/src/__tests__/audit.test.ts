/** Regressions from the audit of the straggler, majority and recovery work. Nothing leaves the process. */
import { describe, it, expect } from 'vitest';
import {
  createContext,
  createMemoryCache,
  executeFlareCommand,
  FlareStrictError,
  type HttpClient,
  type HttpResponse,
  type RunOptions,
} from '../index.js';

interface Body {
  model: string;
  temperature?: number;
  messages: { content: string }[];
}

const ok = (content: string, model: string, finish = 'stop'): HttpResponse => ({
  status: 200,
  headers: { 'x-broker-model': model },
  data: { choices: [{ message: { content }, finish_reason: finish }] },
});
const refused = (status: number, message: string): HttpResponse => ({
  status,
  data: { error: { code: 'invalid_request', message } },
});
/** A stream that says `text` and then only stays alive. */
const stalls = (text: string, signal?: AbortSignal): HttpResponse => ({
  status: 200,
  headers: {},
  data: new ReadableStream({
    start(controller) {
      const chunk = { choices: [{ delta: { content: text } }] };
      controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(chunk)}\n\n`));
      signal?.addEventListener('abort', () => controller.error(signal.reason));
    },
  }),
});

function relay(reply: (body: Body, signal?: AbortSignal) => HttpResponse, options: RunOptions = {}) {
  const calls: Body[] = [];
  const httpClient: HttpClient = {
    get: async () => {
      throw new Error('unexpected GET');
    },
    async post(_url, body, request) {
      calls.push(body as unknown as Body);
      return reply(body as unknown as Body, request?.signal);
    },
  };
  const retry = { attempts: 1, baseDelayMs: 1, maxDelayMs: 5 };
  return { context: createContext({ apiKey: 'rk_test', httpClient, retry, ...options }), calls };
}

describe('audit regressions', () => {
  it('counts a majority of the models asked when told how many there were', async () => {
    const { context } = relay((b) => ok('yes', b.model));
    const run = await executeFlareCommand('{ flare model:a,b majority `Q` }', context, { majorityAsked: 5 });
    expect(run.operations[0]).toMatchObject({ outcome: 'fallback', votes: { count: 2, of: 5, needed: 3 } });
    expect(run.status).toBe('degraded');
  });

  it('names no model in a failure of majority', async () => {
    const { context } = relay((b) => ok(b.model, b.model));
    const run = await executeFlareCommand('{ flare model:a,b majority `Q` }', context);
    expect(run.diagnostics[0].message).toMatch(/^majority failed: No majority/);
    const strict = executeFlareCommand('{ flare model:a,b strict majority `Q` }', context);
    await expect(strict).rejects.toThrow(FlareStrictError);
    await expect(strict).rejects.toThrow(/^Strict mode: majority failed: No majority/);
  });

  it('does not wait for a hung model when another has failed, and keeps what it wrote', async () => {
    const { context, calls } = relay((b, signal) => {
      if (b.model === 'bad') return refused(400, 'nope');
      return b.model === 'hung' ? stalls('half an ans', signal) : ok('answer', b.model);
    });
    const run = await executeFlareCommand('{ flare model:bad,ok,hung sum:ok `Q` }', context, {
      stragglers: { graceMs: 20 },
    });
    expect(run.modelResponses[2]).toMatchObject({ errorCode: 'dropped', partial: 'half an ans', success: false });
    expect(run.modelResponses[2].error).toBe(
      'Not waited for: 1 of 3 models had answered, 1 had failed and 20 ms more had passed'
    );
    expect(run.result).toBe('answer');
    expect(calls.length).toBe(3);
  });

  it('asks each repetition once after one refusal of temperature', async () => {
    const { context, calls } = relay((b) =>
      b.temperature === undefined ? ok('1', b.model) : refused(400, 'temperature is not supported')
    );
    const run = await executeFlareCommand('{ flare model:a,a,a vote `Q` }', context);
    expect(calls.length).toBe(4);
    expect(calls.filter((c) => c.temperature !== undefined).length).toBe(1);
    expect(run.status).toBe('ok');
  });

  it('warns when the check gives nothing usable', async () => {
    for (const verdict of ['', 'perhaps']) {
      const { context } = relay((b) => (b.model === 'j' ? ok(verdict, 'j') : ok('same', b.model)));
      const run = await executeFlareCommand('{ flare model:p,q first:f check:j exact sum `Q` }', context);
      expect(run.escalation).toMatchObject({ escalated: true, reason: 'failed' });
      expect(run.status).toBe('degraded');
      expect(run.diagnostics).toContainEqual(expect.objectContaining({ severity: 'warning', code: 'check_failed' }));
    }
  });

  it('caches neither a cut-off nor a dropped answer', async () => {
    const stored: string[] = [];
    const memory = createMemoryCache();
    const cache = { get: memory.get, set: (key: string, a: { response: string }) => void stored.push(a.response) };
    const { context } = relay((b, signal) => {
      if (b.model === 'slow') return stalls('partly', signal);
      return b.model === 'cut' ? ok('cu', b.model, 'length') : ok(`whole ${b.model}`, b.model);
    });
    await executeFlareCommand('{ flare model:x,cut,slow max:5 sum:x `Q` }', context, {
      cache,
      stragglers: { graceMs: 10 },
    });
    expect(stored).toEqual(['whole x']);
  });
});
