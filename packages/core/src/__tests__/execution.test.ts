import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  createContext,
  createLimiter,
  estimateCalls,
  examples,
  executeFlareCommand,
  parseFlare,
  readChoice,
  FlareApiError,
  FlareBudgetError,
  FlareParseError,
  FlareStrictError,
  type FlareEvent,
  type HttpClient,
  type HttpResponse,
  type RunOptions,
} from '../index.js';

interface Body {
  model: string;
  messages: { role: string; content: string }[];
  temperature?: number;
  max_tokens?: number;
}

type Reply = string | HttpResponse;

const refused = (code = 'model_not_found', status = 404): HttpResponse => ({
  status,
  data: { error: { code, message: `refused: ${code}` } },
});

/** A relay that answers from `reply`; nothing leaves the process. */
function relay(reply: (body: Body) => Reply | Promise<Reply>, options: RunOptions = {}) {
  const calls: Body[] = [];
  const httpClient: HttpClient = {
    get: async () => {
      throw new Error('unexpected GET');
    },
    async post(_url, body) {
      const sent = body as unknown as Body;
      calls.push(sent);
      const answer = await reply(sent);
      if (typeof answer !== 'string') return answer;
      return {
        status: 200,
        headers: { 'x-broker-model': `${sent.model}@host` },
        data: {
          choices: [{ message: { content: answer }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 2, completion_tokens: 3, total_tokens: 5 },
        },
      };
    },
  };
  const context = createContext({ apiKey: 'rk_test', httpClient, retry: { attempts: 1 }, ...options });
  return { context, calls };
}

const prompt = (body: Body) => body.messages[body.messages.length - 1].content;
const isJudge = (body: Body) => prompt(body).startsWith('You are judging');

afterEach(() => vi.useRealTimers());

describe('request parameters', () => {
  it('defaults to auto at temperature 1 with no max_tokens or system message', async () => {
    const { context, calls } = relay(() => 'ok');
    await executeFlareCommand('{ flare `Hi` }', context);
    expect(calls).toEqual([
      {
        model: 'auto',
        temperature: 1,
        messages: [{ role: 'user', content: 'Hi' }],
        // Always streamed: a silent request is cut off by the relay's gateway.
        stream: true,
        stream_options: { include_usage: true },
      },
    ]);
  });

  it('sends max and system with the model calls and the writing operations', async () => {
    const { context, calls } = relay((b) => `answer of ${b.model}`);
    await executeFlareCommand('{ flare model:a,b max:600 system:`Answer in German.` temp:0.2 sum `Q?` }', context);
    expect(calls).toHaveLength(3);
    for (const call of calls) {
      expect(call.max_tokens).toBe(600);
      expect(call.messages[0]).toEqual({ role: 'system', content: 'Answer in German.' });
    }
    expect(calls.map((c) => c.temperature)).toEqual([0.2, 0.2, 0.5]);
  });

  it('gives the judge the question and instructions but no system message or max', async () => {
    const { context, calls } = relay((b) => (isJudge(b) ? '1' : `answer of ${b.model}`));
    await executeFlareCommand('{ flare model:a,b max:40 system:`Be terse.` vote `Which one?` }', context);
    const judge = calls[2];
    expect(judge.max_tokens).toBeUndefined();
    expect(judge.messages).toHaveLength(1);
    expect(prompt(judge)).toContain('Question:\nWhich one?');
    expect(prompt(judge)).toContain('Be terse.');
    expect(prompt(judge)).toContain('Response 2:\nanswer of b');
  });

  it.each(['sum', 'diff', 'exp'])('gives %s the question', async (operation) => {
    const { context, calls } = relay((b) => `answer of ${b.model}`);
    await executeFlareCommand(`{ flare model:a,b ${operation} \`Why is the sky blue?\` }`, context);
    expect(prompt(calls[2])).toContain('Question:\nWhy is the sky blue?');
  });

  it('asks the first model that answered to run an operation', async () => {
    const { context, calls } = relay((b) => (b.model === 'a' ? refused() : `answer of ${b.model}`));
    const { operations } = await executeFlareCommand('{ flare model:a,b,c sum `Q` }', context);
    expect(calls.map((c) => c.model)).toEqual(['a', 'b', 'c', 'b']);
    expect(operations[0]).toMatchObject({ outcome: 'applied', model: 'b' });
  });
});

describe('vote', () => {
  const answers: Record<string, string> = { a: 'First.\n\nWith *detail*.', b: '  Second  answer  ', c: '7' };

  it('returns the chosen answer verbatim and says which', async () => {
    const { context } = relay((b) => (isJudge(b) ? 'Response 3' : answers[b.model]));
    const run = await executeFlareCommand('{ flare model:a,b,c vote `Q` }', context);
    expect(run.result).toBe('7');
    expect(run.operations[0].choice).toEqual({ candidate: 2, modelIndex: 2, model: 'c', answeredBy: 'c@host' });
    expect(run.status).toBe('ok');
  });

  it('numbers only the answers the judge saw', async () => {
    const { context } = relay((b) => (isJudge(b) ? '1' : b.model === 'a' ? refused() : answers[b.model]));
    const run = await executeFlareCommand('{ flare model:a,b,c vote `Q` }', context);
    expect(run.operations[0].choice).toEqual({ candidate: 0, modelIndex: 1, model: 'b', answeredBy: 'b@host' });
    expect(run.result).toBe('Second  answer');
  });

  it('falls back to the first answer, visibly, when the judge names none', async () => {
    const { context } = relay((b) => (isJudge(b) ? 'Both are good.' : answers[b.model]));
    const run = await executeFlareCommand('{ flare model:a,b vote `Q` }', context);
    expect(run.result).toBe(answers.a);
    expect(run.status).toBe('degraded');
    expect(run.operations[0]).toMatchObject({
      outcome: 'fallback', errorCode: 'vote_unreadable', choice: { candidate: 0 }, usage: { total_tokens: 15 },
    });
  });

  it('reports the choice on the event of a failed judge', async () => {
    const events: FlareEvent[] = [];
    const { context } = relay((b) => (isJudge(b) ? refused() : answers[b.model]));
    await executeFlareCommand('{ flare model:a,b vote `Q` }', context, { onEvent: (e) => events.push(e) });
    const end = events.find((e) => e.type === 'operation-end');
    expect(end).toMatchObject({ report: { outcome: 'fallback', choice: { candidate: 0, model: 'a' } } });
  });

  it.each<[string, string[], number | null]>([
    ['2', ['x', 'y'], 1],
    ['**2.**', ['x', 'y'], 1],
    ['Response 2', ['x', 'y'], 1],
    ['The best response is 2.', ['x', 'y'], 1],
    ['Answer #1: it is clearer', ['x', 'y'], 0],
    ['{"choice": 2}', ['x', 'y'], 1],
    ['<think>1 or 2?</think>\n2', ['x', 'y'], 1],
    ['Selected: response 2', ['x', 'y'], 1],
    ['Paris is the capital.', ['Lyon.', 'Paris is the  capital.'], 1],
    ['1. Use insertion sort.', ['Use quicksort.', '1. Use insertion sort.'], 1],
    ['2', ['4', '2'], 1],
    ['3', ['x', 'y'], null],
    ['0', ['x', 'y'], null],
    ['1001 is prime', ['x', 'y'], null],
    ['1 and 2 are equal', ['x', 'y'], null],
    ['2 reasons favour the first', ['x', 'y', 'z'], 1],
    ['Both are good.', ['x', 'y'], null],
    ['', ['x', 'y'], null],
  ])('reads %j', (reply, candidates, expected) => {
    expect(readChoice(reply, candidates)).toBe(expected);
  });
});

describe('operations as written', () => {
  it('runs a repeated exp twice, each with its own model', async () => {
    const { context, calls } = relay((b) => `from ${b.model}`);
    const run = await executeFlareCommand('{ flare model:a exp:x exp:y `Q` }', context);
    expect(calls.map((c) => c.model)).toEqual(['a', 'x', 'y']);
    expect(prompt(calls[2])).toContain('from x');
    expect(run.result).toBe('from y');
  });

  it('reports a second reducer as skipped', async () => {
    const { context, calls } = relay((b) => (isJudge(b) ? '1' : `from ${b.model}`));
    const run = await executeFlareCommand('{ flare model:a,b vote sum `Q` }', context);
    expect(calls).toHaveLength(3);
    expect(run.operations.map((o) => o.outcome)).toEqual(['applied', 'skipped']);
    expect(run.status).toBe('ok');
    expect(run.diagnostics).toEqual([
      expect.objectContaining({ code: 'operation_skipped', severity: 'info', operationIndex: 1 }),
    ]);
  });

  it('says what filter removed', async () => {
    const long = 'A long enough answer about prime numbers';
    const { context } = relay((b) => (b.model === 'b' ? 'No' : long));
    const run = await executeFlareCommand('{ flare model:a,b,c filter `Q` }', context);
    expect(run.operations[0].dropped).toEqual([
      { candidate: 1, reason: 'short', modelIndex: 1 },
      { candidate: 2, reason: 'duplicate', modelIndex: 2 },
    ]);
    expect(run.result).toBe(long);
    expect(run.diagnostics.map((d) => d.code)).toEqual(['answers_filtered']);
  });
});

describe('structured result', () => {
  it('has status ok, a trace and summed usage', async () => {
    const { context } = relay((b) => (isJudge(b) ? '2' : `from ${b.model}`));
    const run = await executeFlareCommand('{ flare model:a,b vote `Q` }', context);
    expect(run.status).toBe('ok');
    expect(run.diagnostics).toEqual([]);
    expect(run.usage).toEqual({ calls: 3, tokens: 15, promptTokens: 6, completionTokens: 9 });
    expect(run.trace.map((t) => [t.kind, t.index, t.model, t.ok])).toEqual([
      ['model', 0, 'a', true],
      ['model', 1, 'b', true],
      ['operation', 0, 'a', true],
    ]);
    expect(run.trace[2]).toMatchObject({ operation: 'vote', answeredBy: 'a@host' });
    for (const entry of run.trace) expect(entry.durationMs).toBeGreaterThanOrEqual(0);
  });

  it('is degraded when a model fails, and counts the failed call', async () => {
    const { context } = relay((b) => (b.model === 'bad' ? refused() : 'ok'));
    const run = await executeFlareCommand('{ flare model:ok,bad `Q` }', context);
    expect(run.status).toBe('degraded');
    expect(run.diagnostics[0]).toMatchObject({ code: 'model_failed', severity: 'warning', modelIndex: 1 });
    expect(run.usage.calls).toBe(2);
    expect(run.trace[1]).toMatchObject({ ok: false, errorCode: 'model_not_found' });
  });

  it('is degraded when an answer is cut off', async () => {
    const { context } = relay(() => ({
      status: 200,
      data: { choices: [{ message: { content: 'half an' }, finish_reason: 'length' }] },
    }));
    const run = await executeFlareCommand('{ flare max:2 `Q` }', context);
    expect(run.status).toBe('degraded');
    expect(run.modelResponses[0].finishReason).toBe('length');
    expect(run.diagnostics[0].code).toBe('answer_truncated');
  });

  it('notes combined answers and legacy model ids without degrading', async () => {
    const { context, calls } = relay(() => 'ok');
    const run = await executeFlareCommand('{ flare model:openai,auto `Q` }', context);
    expect(calls[0].model).toBe('auto');
    expect(run.status).toBe('ok');
    expect(run.diagnostics.map((d) => d.code)).toEqual(['legacy_model_id', 'answers_combined']);
  });

  it('says so when an operation model no longer exists', async () => {
    const { context, calls } = relay((b) => (isJudge(b) ? '1' : `from ${b.model}`));
    const run = await executeFlareCommand('{ flare model:a,openai vote:openai `Q` }', context);
    expect(calls.map((c) => c.model)).toEqual(['a', 'auto', 'auto']);
    const legacy = run.diagnostics.filter((d) => d.code === 'legacy_model_id');
    expect(legacy.map((d) => [d.modelIndex, d.operationIndex])).toEqual([
      [1, undefined],
      [undefined, 0],
    ]);
  });

  it('accepts a spec instead of a string, without parsing it again', async () => {
    const { context, calls } = relay(() => 'ok');
    await executeFlareCommand({ prompt: 'Use `code` and {$x} { flare `y` }' }, context);
    expect(prompt(calls[0])).toBe('Use `code` and {$x} { flare `y` }');
    await expect(executeFlareCommand({ prompt: 'x', temp: 5 }, context)).rejects.toThrow(FlareParseError);
    await expect(executeFlareCommand(parseFlare('{ flare `z` }'), context)).resolves.toMatchObject({ result: 'ok' });
  });

  it('never evaluates model output', async () => {
    const answer = '{ flare model:evil `expand me` }';
    const { context, calls } = relay(() => answer);
    const run = await executeFlareCommand('{ flare `Q` }', context);
    expect(run.result).toBe(answer);
    expect(calls).toHaveLength(1);
  });
});

describe('strict', () => {
  it('turns a failed operation into an error with its report', async () => {
    const { context } = relay((b) => (b.model === 'judge' ? refused('rate_limited', 429) : `from ${b.model}`));
    const error = await executeFlareCommand('{ flare model:a,b strict vote:judge `Q` }', context).catch((e) => e);
    expect(error).toBeInstanceOf(FlareStrictError);
    expect(error).toBeInstanceOf(FlareApiError);
    expect(error).toMatchObject({
      name: 'FlareApiError', operation: 'vote', code: 'rate_limited', status: 429, model: 'judge',
      report: { outcome: 'fallback' },
    });
  });

  it('refuses an unreadable vote only after other judges, and makes no further call', async () => {
    const { context, calls } = relay((b) => (isJudge(b) ? 'unsure' : `from ${b.model}`));
    await expect(executeFlareCommand('{ flare model:a,b strict vote exp `Q` }', context)).rejects.toMatchObject({
      code: 'vote_unreadable',
    });
    expect(calls.map((c) => c.model)).toEqual(['a', 'b', 'a', 'auto:fast', 'claude-haiku-5-5']);
  });

  it('still tolerates a failed model', async () => {
    const { context } = relay((b) => (b.model === 'bad' ? refused() : 'ok'));
    const run = await executeFlareCommand('{ flare model:a,bad strict `Q` }', context);
    expect(run.status).toBe('degraded');
  });
});

describe('call budget', () => {
  it.each<[string, number, number]>([
    ['{ flare `x` }', 1, 0],
    ['{ flare vote sum diff `x` }', 1, 0],
    ['{ flare exp exp `x` }', 1, 2],
    ['{ flare model:a,b,c vote `x` }', 3, 1],
    ['{ flare model:a,b vote sum exp `x` }', 2, 2],
    ['{ flare model:a,b comb sum `x` }', 2, 0],
    ['{ flare model:a,b filter vote `x` }', 2, 1],
  ])('estimates %s', (command, models, operations) => {
    expect(estimateCalls(command)).toEqual({ models, operations, total: models + operations });
  });

  it('refuses more than 20 calls before the first request', async () => {
    const { context, calls } = relay(() => 'ok');
    const command = `{ flare model:${Array(21).fill('a').join(',')} \`x\` }`;
    const error = await executeFlareCommand(command, context).catch((e) => e);
    expect(error).toBeInstanceOf(FlareBudgetError);
    expect(error).toMatchObject({ code: 'budget_exceeded', estimate: 21, maxCalls: 20 });
    expect(calls).toHaveLength(0);
  });

  it('takes the limit from the context or the options', async () => {
    const { context, calls } = relay(() => 'ok', { maxCalls: 1 });
    await expect(executeFlareCommand('{ flare model:a,b `x` }', context)).rejects.toThrow(/limit of 1/);
    await expect(executeFlareCommand('{ flare model:a,b `x` }', context, { maxCalls: 2 })).resolves.toBeDefined();
    await expect(executeFlareCommand('{ flare `x` }', context, { maxCalls: NaN })).rejects.toThrow(FlareBudgetError);
    expect(calls).toHaveLength(2);
  });
});

describe('concurrency', () => {
  /** Answers after a tick and records the most requests in flight. */
  function slow(options: RunOptions = {}) {
    let active = 0;
    const seen = { peak: 0 };
    const mock = relay(async (b) => {
      seen.peak = Math.max(seen.peak, ++active);
      await new Promise((resolve) => setTimeout(resolve, 2));
      active--;
      return `from ${b.model}`;
    }, options);
    return { ...mock, seen };
  }
  const nine = '{ flare model:a,b,c,d,e,f,g,h,i `x` }';

  it('has at most 4 calls in flight and keeps the order of answers', async () => {
    const { context, seen } = slow();
    const run = await executeFlareCommand(nine, context);
    expect(seen.peak).toBe(4);
    expect(run.modelResponses.map((r) => r.response)).toEqual([...'abcdefghi'].map((m) => `from ${m}`));
  });

  it('honours concurrency and a shared limiter', async () => {
    const one = slow();
    await executeFlareCommand(nine, one.context, { concurrency: 2 });
    expect(one.seen.peak).toBe(2);

    const shared = slow({ limiter: createLimiter(3) });
    await Promise.all([executeFlareCommand(nine, shared.context), executeFlareCommand(nine, shared.context)]);
    expect(shared.seen.peak).toBe(3);
  });

  it('starts no waiting call after an abort', async () => {
    const controller = new AbortController();
    const { context, calls } = relay(async () => {
      controller.abort();
      return 'late';
    });
    await expect(
      executeFlareCommand(nine, context, { concurrency: 1, signal: controller.signal })
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(calls).toHaveLength(1);
  });

  it('keeps the context signal when the option is undefined', async () => {
    const { context, calls } = relay(() => 'ok', { signal: AbortSignal.abort() });
    await expect(executeFlareCommand('{ flare `x` }', context, { signal: undefined })).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(calls).toHaveLength(0);
  });

  it('frees the slot of a failed task and refuses a limit below 1', async () => {
    const limiter = createLimiter(1);
    await expect(limiter.run(() => Promise.reject(new Error('no')))).rejects.toThrow('no');
    await expect(limiter.run(async () => 'yes')).resolves.toBe('yes');
    expect(() => createLimiter(0)).toThrow(RangeError);
  });
});

describe('progress events', () => {
  it('are sent in order', async () => {
    const events: FlareEvent[] = [];
    const { context } = relay((b) => (isJudge(b) ? '1' : `from ${b.model}`), { onEvent: (e) => events.push(e) });
    const run = await executeFlareCommand('{ flare model:a,b vote sum `x` }', context);
    expect(events.map((e) => e.type).filter((type) => type !== 'delta')).toEqual([
      'run-start', 'model-start', 'model-start', 'model-end', 'model-end',
      'operation-start', 'operation-end', 'operation-end', 'run-end',
    ]);
    expect(events[0]).toMatchObject({ estimate: { total: 3 } });
    expect(events[events.length - 1]).toMatchObject({ result: run });
  });

  it('end with run-error when the run fails', async () => {
    const events: FlareEvent[] = [];
    const { context } = relay(() => refused());
    await expect(
      executeFlareCommand('{ flare `x` }', context, { onEvent: (e) => events.push(e) })
    ).rejects.toThrow(/All models failed/);
    expect(events.map((e) => e.type)).toEqual(['run-start', 'model-start', 'model-end', 'run-error']);
  });

  it('say when a call waits to be sent again', async () => {
    vi.useFakeTimers();
    const once = new Set(['b', 'j']);
    const events: FlareEvent[] = [];
    const { context } = relay((body) =>
      once.delete(body.model) ? { ...refused('rate_limited', 429), headers: { 'retry-after': '2' } } : isJudge(body) ? '1' : body.model
    );
    const { provider } = createContext({ apiKey: 'rk_test' });
    const run = executeFlareCommand('{ flare model:a,b vote:j `x` }', { ...context, provider }, {
      onEvent: (e) => events.push(e),
    });
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(run).resolves.toMatchObject({ status: 'ok' });
    expect(events.filter((e) => e.type === 'retry')).toEqual([
      expect.objectContaining({ kind: 'model', index: 1, model: 'b', delayMs: 2000, code: 'rate_limited', status: 429, attempt: 1 }),
      expect.objectContaining({ kind: 'operation', index: 0, model: 'j', delayMs: 2000 }),
    ]);
  });

  it('ignore a listener that throws', async () => {
    const { context } = relay(() => 'ok');
    const onEvent = () => {
      throw new Error('broken listener');
    };
    await expect(executeFlareCommand('{ flare `x` }', context, { onEvent })).resolves.toMatchObject({ result: 'ok' });
  });
});

describe('examples', () => {
  it('are unique, described and within the budget', () => {
    expect(examples.length).toBeGreaterThanOrEqual(2);
    expect(new Set(examples.map((e) => e.id)).size).toBe(examples.length);
    for (const example of examples) {
      for (const field of [example.id, example.title, example.category, example.description]) {
        expect(field.trim()).not.toBe('');
      }
      expect(estimateCalls(example.command).total).toBeLessThanOrEqual(20);
    }
  });
});
