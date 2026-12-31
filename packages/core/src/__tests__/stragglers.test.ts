/** Stragglers, time limits, honest and parallel recovery, `exact`. Nothing leaves the process. */
import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  createContext,
  createLimiter,
  executeFlareCommand,
  parseFlare,
  printFlare,
  readChoice,
  type HttpClient,
  type HttpResponse,
  type RunOptions,
} from '../index.js';

interface Body {
  model: string;
  max_tokens?: number;
  temperature?: number;
  messages: { content: string }[];
}

const ok = (content: string, model: string, finish = 'stop'): HttpResponse => ({
  status: 200,
  headers: { 'x-broker-model': model },
  data: { choices: [{ message: { content }, finish_reason: finish }] },
});
const empty = (model: string) => ok('', model, 'length');
const error = (status: number, code: string, message = code): HttpResponse => ({
  status,
  data: { error: { code, message } },
});
const isJudge = (body: Body) => body.messages.at(-1)!.content.startsWith('You are judging');
const HANG = Symbol('hang');
type Reply = HttpResponse | typeof HANG;

/** A relay where `HANG` never answers and `after` answers late. */
function relay(reply: (body: Body) => Reply | Promise<Reply>, options: RunOptions = {}) {
  const calls: Body[] = [];
  const aborted: string[] = [];
  const httpClient: HttpClient = {
    get: async () => {
      throw new Error('unexpected GET');
    },
    async post(_url, body, request) {
      const sent = body as unknown as Body;
      calls.push(sent);
      const cancelled = new Promise<never>((_, reject) =>
        request!.signal?.addEventListener('abort', () => {
          aborted.push(sent.model);
          reject(request!.signal!.reason);
        })
      );
      const answer = await Promise.race([Promise.resolve(reply(sent)), cancelled]);
      return answer === HANG ? cancelled : answer;
    },
  };
  const context = createContext({ apiKey: 'rk_test', httpClient, retry: { attempts: 1, baseDelayMs: 1, maxDelayMs: 5 }, ...options });
  return { context, calls, aborted, asked: () => calls.map((c) => c.model) };
}

const slowOne = (b: Body) => (b.model === 'slow' ? HANG : ok(isJudge(b) ? '2' : `from ${b.model}`, b.model));
const later = <T>(ms: number, value: T) => new Promise<T>((resolve) => setTimeout(() => resolve(value), ms));

afterEach(() => vi.useRealTimers());

describe('stragglers', () => {
  it.each(['vote', 'sum', 'exp'])('%s goes on without the slowest after the grace period', async (operation) => {
    vi.useFakeTimers();
    const { context, aborted } = relay(slowOne);
    const running = executeFlareCommand(`{ flare model:a,b,slow ${operation}:a \`Q\` }`, context);
    await vi.advanceTimersByTimeAsync(14_000);
    expect(aborted).toEqual([]);
    await vi.advanceTimersByTimeAsync(2_000);
    const run = await running;
    expect(aborted).toEqual(['slow']);
    expect(run.status).toBe('degraded');
    expect(run.modelResponses[2]).toMatchObject({ success: false, errorCode: 'dropped' });
    expect(run.diagnostics).toEqual([expect.objectContaining({ code: 'model_dropped', modelIndex: 2 })]);
    expect(run.diagnostics[0].message).toContain('2 of 3');
    expect(run.operations[0].outcome).toBe('applied');
    expect(run.usage.calls).toBe(4);
  });

  it.each([
    ['{ flare model:a,b,slow diff `Q` }', {}],
    ['{ flare model:a,b,slow comb `Q` }', {}],
    ['{ flare model:a,b,slow `Q` }', {}],
    ['{ flare model:a,slow vote `Q` }', {}],
    ['{ flare model:a,b,slow vote `Q` }', { stragglers: false as const }],
  ])('waits for all in %s %o', async (command, options) => {
    vi.useFakeTimers();
    const { context, aborted } = relay(slowOne, options);
    const running = executeFlareCommand(command, context);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(aborted).toEqual([]);
    await vi.advanceTimersByTimeAsync(3_600_000);
    await running;
  });

  it('takes the quorum and grace period from the options, and drops a model still waiting for a place', async () => {
    const { context, asked } = relay(slowOne, { stragglers: { quorum: 1, graceMs: 5 } });
    const run = await executeFlareCommand('{ flare model:a,slow,c vote `Q` }', context, { limiter: createLimiter(2) });
    expect(run.result).toBe('from c');
    expect(run.modelResponses[1].errorCode).toBe('dropped');
    expect(asked()).toContain('slow');
  });

  it('still stops when the caller aborts', async () => {
    const controller = new AbortController();
    const { context } = relay(slowOne, { signal: controller.signal });
    const running = executeFlareCommand('{ flare model:a,b,slow vote `Q` }', context);
    setTimeout(() => controller.abort(), 5);
    await expect(running).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('time limits', () => {
  /** A stream that only ever sends keep-alives. */
  const keepAlive = (): HttpResponse => {
    let timer: ReturnType<typeof setInterval>;
    return {
      status: 200,
      headers: {},
      data: new ReadableStream({
        start(c) {
          timer = setInterval(() => c.enqueue(new TextEncoder().encode(': keep-alive\n\n')), 100);
        },
        cancel: () => clearInterval(timer),
      }),
    };
  };

  it('ends the first ask of a model that only sends keep-alives', async () => {
    vi.useFakeTimers();
    const { context } = relay((b) => (b.model === 'a' ? keepAlive() : ok('there', b.model)), {
      recovery: { askTimeoutMs: 1000 },
    });
    const running = executeFlareCommand('{ flare model:a `Q` }', context);
    await vi.advanceTimersByTimeAsync(5_000);
    expect((await running).result).toBe('there');
  });

  it('ends a run within maxDurationMs, keeping time for the operation', async () => {
    vi.useFakeTimers();
    const { context } = relay((b) => (b.model === 'slow' ? keepAlive() : ok(isJudge(b) ? '2' : `from ${b.model}`, b.model)), {
      stragglers: false,
      recovery: { maxDurationMs: 10_000 },
    });
    const started = Date.now();
    let ended = 0;
    const running = executeFlareCommand('{ flare model:a,b,slow vote:a `Q` }', context).finally(() => (ended = Date.now()));
    await vi.advanceTimersByTimeAsync(60_000);
    const run = await running;
    expect(run.operations[0]).toMatchObject({ outcome: 'applied' });
    expect(run.result).toBe('from b');
    expect(ended - started).toBeLessThanOrEqual(10_000);
  });

  it('leaves a judge that hangs enough time for another', async () => {
    vi.useFakeTimers();
    const { context } = relay((b) => (b.model === 'j' ? HANG : ok(isJudge(b) ? '2' : `from ${b.model}`, b.model)), {
      recovery: { maxDurationMs: 10_000 },
    });
    const running = executeFlareCommand('{ flare model:a,b vote:j `Q` }', context);
    await vi.advanceTimersByTimeAsync(20_000);
    const run = await running;
    expect(run.result).toBe('from b');
    expect(run.operations[0].substitute).toBeDefined();
  });
});

describe('honest recovery', () => {
  const listedEmpty = (b: Body) => (b.model.startsWith('m-') ? empty(b.model) : ok(`from ${b.model}`, b.model));

  it('gives each failed model another fallback', async () => {
    const { context } = relay(listedEmpty);
    const run = await executeFlareCommand('{ flare model:m-a,m-b `Q` }', context);
    const subs = run.modelResponses.map((r) => r.substitute);
    expect(new Set(subs).size).toBe(2);
    expect(run.status).toBe('degraded');
    expect(run.diagnostics.filter((d) => d.code === 'model_substituted')).toHaveLength(2);
  });

  it('says when two answers are by one model', async () => {
    const { context } = relay((b) => (b.model === 'm-a' ? empty(b.model) : ok('x', 'same')));
    const run = await executeFlareCommand('{ flare model:m-a,m-b `Q` }', context);
    expect(run.diagnostics[0].message).toContain('not independent');
  });

  it('names the true author of the chosen answer', async () => {
    const { context } = relay((b) => (b.model === 'm-b' ? empty(b.model) : ok(isJudge(b) ? '2' : `from ${b.model}`, b.model)));
    const run = await executeFlareCommand('{ flare model:a,m-b vote:a `Q` }', context);
    expect(run.operations[0].choice).toMatchObject({ model: 'm-b', answeredBy: 'auto:fast' });
  });

  it('exact: asks no model the command does not name', async () => {
    const { context, asked } = relay((b) => empty(b.model));
    await expect(executeFlareCommand('{ flare model:private exact `Q` }', context)).rejects.toMatchObject({
      code: 'empty_response',
    });
    expect(asked()).toEqual(['private', 'private']);
  });

  it('exact: another judge is only one the command names', async () => {
    const { context, asked } = relay((b) => (b.model === 'j' ? empty(b.model) : ok(isJudge(b) ? '2' : `from ${b.model}`, b.model)));
    const run = await executeFlareCommand('{ flare model:a,b exact vote:j `Q` }', context);
    expect(run.result).toBe('from b');
    expect(asked().every((m) => ['a', 'b', 'j'].includes(m))).toBe(true);
  });

  it('parses, prints and validates exact', () => {
    expect(parseFlare('{ flare exact `q` }').exact).toBe(true);
    expect(printFlare({ prompt: 'q', exact: true })).toBe('{ flare exact `q` }');
    expect(() => parseFlare('{ flare exact exact `q` }')).toThrow(/Duplicate/);
    expect(() => parseFlare('{ flare exact:yes `q` }')).toThrow(/no value/);
  });
});

describe('parallel recovery', () => {
  it('asks a fallback beside the same model after an empty answer, and takes the first complete one', async () => {
    let asks = 0;
    const { context, asked, aborted } = relay((b) =>
      b.model !== 'a' ? ok('fallback', b.model) : ++asks === 1 ? empty('a') : HANG
    );
    const run = await executeFlareCommand('{ flare model:a `Q` }', context);
    expect(run.result).toBe('fallback');
    expect(asked()).toEqual(['a', 'a', 'auto:fast']);
    expect(aborted).toContain('a');
    expect(run.modelResponses[0].recovery?.map((r) => r.errorCode)).toEqual(['empty_response', 'cancelled', undefined]);
  });

  it('keeps the same model when it is first', async () => {
    let asks = 0;
    const { context } = relay((b) => (b.model !== 'a' ? HANG : ++asks === 1 ? empty('a') : ok('own', 'a')));
    const run = await executeFlareCommand('{ flare model:a `Q` }', context);
    expect(run.result).toBe('own');
    expect(run.modelResponses[0].substitute).toBeUndefined();
    expect(run.status).toBe('ok');
  });

  it('asks in turn when no place is free', async () => {
    let active = 0;
    let peak = 0;
    const { context } = relay(async (b) => {
      peak = Math.max(peak, ++active);
      await later(2, null);
      active--;
      return b.model.startsWith('m') ? empty(b.model) : ok('x', b.model);
    });
    await executeFlareCommand('{ flare model:m1,m2 `Q` }', context, { concurrency: 2 });
    expect(peak).toBe(2);
  });

  it('stops asking once the relay is down for the whole run', async () => {
    const { context, calls } = relay(() => error(503, 'broker_restarting'));
    await expect(executeFlareCommand('{ flare model:a,b,c vote `Q` }', context)).rejects.toMatchObject({
      code: 'broker_restarting',
    });
    expect(calls.length).toBeLessThanOrEqual(9);
  });

  it('remembers within a run that a model refuses temperature', async () => {
    const { context, calls } = relay((b) =>
      'temperature' in b ? error(400, 'invalid_request', 'temperature is not supported') : ok(isJudge(b) ? '1' : `${Math.random()}`, b.model)
    );
    await executeFlareCommand('{ flare model:a,a vote `Q` }', context, { concurrency: 1 });
    expect(calls).toHaveLength(4);
  });
});

describe('vote fixes', () => {
  it.each([
    'Response 1: incorrect, misses ties. Response 2: correct.',
    '1. Wrong: misses ties.\n2. Correct.',
    '1) has a bug; 2) is right',
    'Not 1',
    '1 is incorrect',
    'Response 1 is not the best',
    'I cannot choose 1',
  ])('reads no choice from %j', (reply) => {
    expect(readChoice(reply, ['x', 'y'])).toBeNull();
  });

  it.each([
    ['2\nResponse 1 is wrong.', 1],
    ['Answer: 2\n\nReason: 1 is not right.', 1],
    ['No. 2', 1],
  ])('reads %j', (reply, choice) => {
    expect(readChoice(reply, ['x', 'y'])).toBe(choice);
  });

  it('pays no judge for identical answers', async () => {
    const { context, calls } = relay((b) => ok('7', b.model));
    const run = await executeFlareCommand('{ flare model:a,a,a vote:j `Q` }', context);
    expect(calls).toHaveLength(3);
    expect(run.status).toBe('ok');
    expect(run.operations[0]).toMatchObject({ outcome: 'skipped', reason: 'identical', choice: { candidate: 0 } });
  });
});
