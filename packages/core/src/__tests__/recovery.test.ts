import { describe, it, expect, vi } from 'vitest';
import {
  createContext,
  executeFlareCommand,
  recoveryDefaults,
  FlareStrictError,
  type FlareEvent,
  type HttpClient,
  type HttpResponse,
  type RunOptions,
} from '../index.js';

interface Body {
  model: string;
  max_tokens?: number;
  messages: { content: string }[];
}

const ok = (content: string, finish = 'stop', model = 'served'): HttpResponse => ({
  status: 200,
  headers: { 'x-broker-model': model },
  data: {
    choices: [{ message: { content }, finish_reason: finish }],
    usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 },
  },
});
const empty = () => ok('', 'length');
const error = (status: number, code: string): HttpResponse => ({ status, data: { error: { code, message: code } } });

/** A relay answering from `reply`; nothing leaves the process. */
function relay(reply: (body: Body, n: number) => HttpResponse | Error, options: RunOptions = {}) {
  const calls: Body[] = [];
  const timeouts: number[] = [];
  const httpClient: HttpClient = {
    get: async () => {
      throw new Error('unexpected GET');
    },
    async post(_url, body, request) {
      const sent = body as unknown as Body;
      calls.push(sent);
      timeouts.push(request!.timeout!);
      const answer = reply(sent, calls.length);
      if (answer instanceof Error) throw answer;
      return answer;
    },
  };
  const context = createContext({ apiKey: 'rk_test', httpClient, retry: { attempts: 1, baseDelayMs: 1, maxDelayMs: 5 }, ...options });
  return { context, calls, timeouts, asked: () => calls.map((c) => c.model) };
}

const isJudge = (body: Body) => body.messages.at(-1)!.content.startsWith('You are judging');
const timedOut = () => Object.assign(new Error('Request timed out'), { name: 'TimeoutError' });

describe('recovery', () => {
  it('leaves a good first answer alone', async () => {
    const { context, calls } = relay(() => ok('fine'));
    const run = await executeFlareCommand('{ flare model:a `Q` }', context);
    expect(calls).toHaveLength(1);
    expect(calls[0].max_tokens).toBeUndefined();
    expect(run.modelResponses[0].recovery).toBeUndefined();
    expect(run.diagnostics).toEqual([]);
  });

  it('asks the same model with more room and time, then other models', async () => {
    const events: FlareEvent[] = [];
    const { context, calls, timeouts, asked } = relay((_b, n) => (n < 3 ? empty() : ok('there', 'stop', 'other')));
    const run = await executeFlareCommand('{ flare model:a max:5 `Q` }', context, { onEvent: (e) => events.push(e) });
    expect(asked()).toEqual(['a', 'a', 'auto:fast']);
    // An empty answer had no room to speak, so the cap goes up despite `max:`.
    expect(calls[0].max_tokens).toBe(5);
    expect(calls.slice(1).every((c) => (c.max_tokens as number) >= 16000)).toBe(true);
    expect(timeouts[1]).toBeGreaterThan(timeouts[0]);
    expect(run.result).toBe('there');
    expect(run.status).toBe('degraded');
    expect(run.modelResponses[0]).toMatchObject({ answeredBy: 'other', substitute: 'auto:fast', recovery: [{ ok: false }, { ok: false }, { ok: true }] });
    expect(run.usage).toMatchObject({ calls: 3, tokens: 9 });
    expect(run.diagnostics).toEqual([expect.objectContaining({ code: 'model_substituted', severity: 'warning' })]);
    expect(events.filter((e) => e.type === 'recovery')).toMatchObject([{ next: 'a' }, { next: 'auto:fast' }]);
  });

  it.each([
    ['a timeout', timedOut],
    ['a network failure', () => new TypeError('fetch failed')],
    ['an upstream failure', () => error(503, 'no_eligible_driver')],
  ])('recovers from %s', async (_name, failure) => {
    const { context } = relay((b) => (b.model === 'a' ? failure() : ok('there')));
    const run = await executeFlareCommand('{ flare model:a `Q` }', context);
    expect(run.result).toBe('there');
  });

  it('skips the failed model among the fallbacks and bounds the asks', async () => {
    const { context, asked } = relay(empty);
    await expect(executeFlareCommand('{ flare model:auto:fast `Q` }', context)).rejects.toMatchObject({
      code: 'empty_response',
      message: expect.stringContaining('also tried'),
    });
    const others = recoveryDefaults.fallbackModels.filter((m) => m !== 'auto:fast');
    expect(asked()).toEqual(['auto:fast', 'auto:fast', ...others]);
    expect(asked().length).toBeLessThanOrEqual(recoveryDefaults.maxAttempts);
  });

  it.each([
    [401, 'invalid_api_key'],
    [429, 'daily_cap_exceeded'],
    [400, 'invalid_request'],
    [502, 'upstream_auth_failed'],
    [404, 'model_not_found'],
  ])('does not escalate %i %s', async (status, code) => {
    const { context, calls } = relay(() => error(status, code));
    await expect(executeFlareCommand('{ flare model:a `Q` }', context)).rejects.toMatchObject({ code });
    expect(calls).toHaveLength(1);
  });

  it('moves past a fallback that refuses the request, but stops at a cap', async () => {
    const replies: Record<string, HttpResponse> = { a: empty(), 'auto:fast': error(404, 'model_not_found') };
    const one = relay((b) => replies[b.model] ?? ok('there'));
    expect((await executeFlareCommand('{ flare model:a `Q` }', one.context)).result).toBe('there');

    const two = relay((b) => (b.model === 'a' ? empty() : error(429, 'daily_cap_exceeded')));
    await expect(executeFlareCommand('{ flare model:a `Q` }', two.context)).rejects.toMatchObject({
      code: 'daily_cap_exceeded',
    });
    expect(two.calls).toHaveLength(3);
  });

  it('asks for the whole of a cut-off answer', async () => {
    const { context, calls } = relay((_b, n) => (n === 1 ? ok('half', 'length') : ok('half and the rest')));
    const run = await executeFlareCommand('{ flare model:a `Q` }', context);
    expect(run.result).toBe('half and the rest');
    expect(run.status).toBe('ok');
    expect(calls.map((c) => [c.model, c.max_tokens])).toEqual([['a', undefined], ['a', 16000]]);
  });

  it('keeps the longest answer when all are cut off', async () => {
    const texts = ['a long first part', 'short', 'mid length'];
    const { context, calls } = relay((_b, n) => ok(texts[n - 1], 'length'));
    const run = await executeFlareCommand('{ flare model:a `Q` }', context);
    expect(calls.map((c) => c.max_tokens)).toEqual([undefined, 16000, 65536]);
    expect(run.result).toBe('a long first part');
    expect(run.diagnostics).toEqual([expect.objectContaining({ code: 'answer_truncated' })]);
  });

  it.each([
    ['fails', () => error(400, 'upstream_4xx')],
    ['is empty', empty],
  ])('keeps a cut-off answer when asking again %s', async (_name, second) => {
    const { context, calls } = relay((_b, n) => (n === 1 ? ok('half', 'length') : second()));
    const run = await executeFlareCommand('{ flare model:a `Q` }', context);
    expect(run.result).toBe('half');
    expect(calls).toHaveLength(2);
  });

  it('stops at once when aborted', async () => {
    const controller = new AbortController();
    const { context, calls } = relay(() => (controller.abort(), empty()), { signal: controller.signal });
    await expect(executeFlareCommand('{ flare model:a `Q` }', context)).rejects.toMatchObject({ name: 'AbortError' });
    expect(calls).toHaveLength(1);
  });

  it('asks a model that refuses temperature without it', async () => {
    const refusal = () => ({ status: 400, data: { error: { code: 'upstream_4xx', message: '`temperature` is deprecated' } } });
    const { context, calls } = relay((b) => ('temperature' in b ? refusal() : ok('there')));
    const run = await executeFlareCommand('{ flare model:a `Q` }', context);
    expect(run.result).toBe('there');
    expect(calls).toHaveLength(2);
  });

  it('waits out a relay that is restarting', async () => {
    const { context } = relay((_b, n) => (n < 4 ? error(503, 'broker_restarting') : ok('back')));
    const run = await executeFlareCommand('{ flare model:a `Q` }', context);
    expect(run.result).toBe('back');
  });

  it('can be switched off', async () => {
    const { context, calls } = relay(empty, { recovery: { maxAttempts: 1 } });
    await expect(executeFlareCommand('{ flare model:a `Q` }', context)).rejects.toMatchObject({ code: 'empty_response' });
    expect(calls).toHaveLength(1);
  });

  it('recovers operations, also under strict', async () => {
    const { context } = relay((b) => (b.model === 'j' ? empty() : ok(isJudge(b) ? '2' : `from ${b.model}`)));
    const run = await executeFlareCommand('{ flare model:a,b strict vote:j `Q` }', context);
    expect(run.status).toBe('degraded'); // another judge than `j`
    expect(run.result).toBe('from b');
    expect(run.operations[0]).toMatchObject({ outcome: 'applied', model: 'j', recovery: expect.any(Array) });
    expect(run.diagnostics).toEqual([expect.objectContaining({ code: 'model_substituted', operationIndex: 0 })]);
  });

  it('asks another judge when a reply names no answer', async () => {
    const { context } = relay((b) => (isJudge(b) ? ok(b.model === 'a' ? 'Both are good.' : '2') : ok(`from ${b.model}`)));
    const run = await executeFlareCommand('{ flare model:a,b vote `Q` }', context);
    expect(run.result).toBe('from b');
    expect(run.status).toBe('degraded');
    expect(run.operations[0]).toMatchObject({
      substitute: 'auto:fast',
      outcome: 'applied',
      recovery: [{ model: 'a', errorCode: 'vote_unreadable' }, { model: 'auto:fast', ok: true }],
    });
    expect(run.usage.calls).toBe(4);
  });

  it('fails a strict vote only when no judge names an answer', async () => {
    const { context } = relay((b) => ok(isJudge(b) ? 'unsure' : `from ${b.model}`));
    const failure = await executeFlareCommand('{ flare model:a,b strict vote `Q` }', context).catch((e) => e);
    expect(failure).toBeInstanceOf(FlareStrictError);
    expect(failure.report.recovery).toHaveLength(recoveryDefaults.maxJudges);
  });

  it('spends no more than the call limit leaves', async () => {
    const { context, calls } = relay((b) => (b.model === 'b' ? ok('fine') : empty()), { maxCalls: 2 });
    const run = await executeFlareCommand('{ flare model:a,b `Q` }', context);
    expect(calls).toHaveLength(2);
    expect(run.usage.calls).toBe(2);
    expect(run.status).toBe('degraded');
  });

  it('asks no other judge beyond the call limit', async () => {
    const { context, calls } = relay((b) => ok(isJudge(b) ? 'unsure' : `from ${b.model}`), { maxCalls: 3 });
    await executeFlareCommand('{ flare model:a,b vote `Q` }', context);
    expect(calls).toHaveLength(3);
  });

  it('ends within the recovery time when a model never responds', async () => {
    vi.useFakeTimers();
    try {
      const httpClient: HttpClient = {
        get: async () => {
          throw new Error('unexpected GET');
        },
        post: async (_url, body, request) =>
          (body as unknown as Body).model === 'b'
            ? ok('fine')
            : new Promise((_, reject) => {
                const id = setTimeout(() => reject(timedOut()), request!.timeout);
                request!.signal?.addEventListener('abort', () => (clearTimeout(id), reject(request!.signal!.reason)));
              }),
      };
      const context = createContext({ apiKey: 'rk_test', httpClient });
      const started = Date.now();
      let ended = 0;
      const running = executeFlareCommand('{ flare model:a,b `Q` }', context).finally(() => (ended = Date.now()));
      await vi.advanceTimersByTimeAsync(60 * 60_000);
      expect((await running).status).toBe('degraded');
      expect(ended - started).toBeLessThanOrEqual(recoveryDefaults.maxDurationMs);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    [401, 'invalid_api_key'],
    [429, 'daily_cap_exceeded'],
  ])('asks no further judge after %i %s, and reports it', async (status, code) => {
    const { context, calls } = relay((b) => (!isJudge(b) ? ok(`from ${b.model}`) : b.model === 'a' ? ok('unsure') : error(status, code)));
    const run = await executeFlareCommand('{ flare model:a,b vote `Q` }', context);
    expect(calls.filter(isJudge)).toHaveLength(2);
    expect(run.operations[0]).toMatchObject({ outcome: 'fallback', errorCode: code, status });
  });

  it('takes a cut-off judge reply that names an answer', async () => {
    const { context, calls } = relay((b) => (isJudge(b) ? ok('Response 2', 'length') : ok(`from ${b.model}`)));
    const run = await executeFlareCommand('{ flare model:a,b vote `Q` }', context);
    expect(run.result).toBe('from b');
    expect(calls).toHaveLength(3);
  });

  it('does not escalate a request rejected once temperature is left out', async () => {
    const reject = (message: string) => ({ status: 400, data: { error: { code: 'invalid_param', message } } });
    const { context, asked } = relay((b) => reject('temperature' in b ? 'no temperature' : 'too long'));
    await expect(executeFlareCommand('{ flare model:a `Q` }', context)).rejects.toMatchObject({ code: 'invalid_param' });
    expect(asked()).toEqual(['a', 'a']);
  });

  it('does not escalate 502 upstream_4xx', async () => {
    const { context, calls } = relay(() => error(502, 'upstream_4xx'));
    await expect(executeFlareCommand('{ flare model:a `Q` }', context)).rejects.toMatchObject({ code: 'upstream_4xx' });
    expect(calls).toHaveLength(1);
  });

  it.each([0, -1, Number.NaN])('still asks with maxAttempts %s', async (maxAttempts) => {
    const { context } = relay(() => ok('fine'), { recovery: { maxAttempts } });
    expect((await executeFlareCommand('{ flare model:a `Q` }', context)).result).toBe('fine');
  });

  it('asks for no more than max:, and keeps the cut-off answer', async () => {
    const { context, calls } = relay(() => ok('half', 'length'));
    const run = await executeFlareCommand('{ flare model:a max:5 `Q` }', context);
    expect(calls).toHaveLength(1);
    expect(run.result).toBe('half');
    expect(run.status).toBe('degraded');
  });

  it('reports the tokens of every judge and one start per step', async () => {
    const events: FlareEvent[] = [];
    const { context } = relay((b) => ok(isJudge(b) ? (b.model === 'a' ? 'unsure' : '2') : `from ${b.model}`));
    const run = await executeFlareCommand('{ flare model:a,b vote `Q` }', context, { onEvent: (e) => events.push(e) });
    expect(run.operations[0].usage?.total_tokens).toBe(6);
    expect(events.filter((e) => e.type === 'operation-start')).toHaveLength(1);
  });
});
