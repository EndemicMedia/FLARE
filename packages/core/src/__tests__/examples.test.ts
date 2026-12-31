import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import {
  advancedExamples,
  createContext,
  executeFlareDocument,
  estimateCalls,
  examples,
  executeFlareCommand,
  parseFlare,
  printFlare,
  runDefaults,
  type HttpClient,
  type HttpResponse,
} from '../index.js';
// @ts-expect-error plain script without types
import { parseArgs, runExample, selectExamples, withModel } from '../../../../scripts/run-examples.mjs';
import * as core from '../index.js';

/** A relay that names candidate 1 to judges and writes a long answer otherwise. */
function mockRelay(reply?: () => HttpResponse) {
  const calls: { model: string; messages: { content: string }[] }[] = [];
  const httpClient: HttpClient = {
    get: async () => {
      throw new Error('unexpected GET');
    },
    async post(_url, body) {
      const sent = body as unknown as (typeof calls)[number];
      calls.push(sent);
      if (reply) return reply();
      const judge = sent.messages[sent.messages.length - 1].content.startsWith('You are judging');
      const label = sent.messages[0].content.includes('one word only');
      const content = judge ? '1' : label ? 'billing' : `An answer number ${calls.length} that is long enough to keep.`;
      return { status: 200, data: { choices: [{ message: { content }, finish_reason: 'stop' }] } };
    },
  };
  const context = createContext({ apiKey: 'rk_test', httpClient, retry: { attempts: 1 } });
  return { context, calls };
}

const specs = examples.map((e) => ({ example: e, spec: parseFlare(e.command) }));

describe('examples', () => {
  it('has 12 to 20, with unique kebab-case ids and complete text', () => {
    expect(examples.length).toBeGreaterThanOrEqual(12);
    expect(examples.length).toBeLessThanOrEqual(20);
    expect(new Set(examples.map((e) => e.id)).size).toBe(examples.length);
    expect(new Set(examples.map((e) => e.title)).size).toBe(examples.length);
    for (const e of examples) {
      expect(e.id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      for (const field of [e.title, e.category, e.description]) expect(field.trim()).not.toBe('');
    }
  });

  it.each(examples)('$id parses and stays within the call limit', (example) => {
    const spec = parseFlare(example.command);
    expect(estimateCalls(spec).total).toBeLessThanOrEqual(runDefaults.maxCalls);
    expect(parseFlare(printFlare(spec)).prompt).toBe(spec.prompt);
  });

  it('are all documented, with the exact command, in docs/EXAMPLES.md', () => {
    const doc = readFileSync(new URL('../../../../docs/EXAMPLES.md', import.meta.url), 'utf8');
    for (const e of examples) expect(doc).toContain(e.command);
  });

  it.each(advancedExamples)('$id runs as a document, documented, with aliases only', async (example) => {
    const { context } = mockRelay();
    const run = await executeFlareDocument(example.text, context);
    expect(run.commands.every((c) => c.success)).toBe(true);
    for (const { command } of run.commands) {
      const { model, first = [], check } = parseFlare(command);
      for (const id of [...model, ...first, ...(check ? [check] : [])]) expect(id).toMatch(/^auto(:[a-z-]+)?$/);
    }
    expect(readFileSync(new URL('../../../../docs/EXAMPLES.md', import.meta.url), 'utf8')).toContain(example.text);
  });

  it('names routing aliases only, so no example goes stale with the catalogue', () => {
    for (const { spec } of specs) {
      const named = [...spec.model, ...spec.operations.flatMap((o) => (o.model ? [o.model] : []))];
      for (const id of named) expect(id).toMatch(/^auto(:[a-z-]+)?$/);
    }
  });

  it('shows every model operation and parameter', () => {
    const operations = new Set(specs.flatMap(({ spec }) => spec.operations.map((o) => o.name)));
    for (const name of ['vote', 'sum', 'diff', 'comb', 'exp', 'majority']) expect(operations).toContain(name);
    for (const key of ['system', 'maxTokens', 'temp'] as const) {
      expect(specs.some(({ spec }) => spec[key] !== undefined)).toBe(true);
    }
    expect(specs.some(({ spec }) => spec.strict)).toBe(true);
  });

  it.each(examples)('$id runs end to end against a mock relay without a warning', async (example) => {
    const { context, calls } = mockRelay();
    const run = await executeFlareCommand(example.command, context);
    expect(run.status).toBe('ok');
    expect(run.result).not.toBe('');
    expect(calls).toHaveLength(estimateCalls(example.command).total);
  });
});

describe('scripts/run-examples.mjs', () => {
  it('reads its options', () => {
    expect(parseArgs(['--only', 'a,b', '--models', 'x', '--concurrency', '2', '--list'])).toEqual({
      list: true,
      only: ['a', 'b'],
      models: ['x'],
      out: undefined,
      concurrency: 2,
    });
    expect(() => parseArgs(['--only'])).toThrow('needs a value');
    expect(() => parseArgs(['--concurrency', '0'])).toThrow('whole number');
    expect(() => parseArgs(['--what', '1'])).toThrow('Unknown option');
  });

  it('selects examples by id and refuses an unknown one', () => {
    expect(selectExamples(examples, [])).toHaveLength(examples.length);
    expect(selectExamples(examples, [examples[1].id])).toEqual([examples[1]]);
    expect(() => selectExamples(examples, ['nope'])).toThrow('No example');
  });

  it('replaces every model of a command, keeping the number of calls', () => {
    const spec = parseFlare('{ flare model:auto:fast,auto:large vote:auto:thinking exp `Q?` }');
    const swapped = withModel(spec, 'm-1');
    expect(swapped.model).toEqual(['m-1', 'm-1']);
    expect(swapped.operations).toEqual([{ name: 'vote', model: 'm-1' }, { name: 'exp' }]);
    expect(estimateCalls(swapped)).toEqual(estimateCalls(spec));
  });

  it('records a run', async () => {
    const { context } = mockRelay();
    const record = await runExample(core, context, examples[0], 'm-1');
    expect(record).toMatchObject({ id: examples[0].id, model: 'm-1', ok: true, rateLimited: false, calls: 3 });
    expect(record.answeredBy.map((c: { asked: string }) => c.asked)).toEqual(['m-1', 'm-1', 'm-1']);
  });

  it('marks a rate limit so that the script stops', async () => {
    const { context } = mockRelay(() => ({ status: 429, data: { error: { code: 'daily_cap_exceeded' } } }));
    const record = await runExample(core, context, examples[0]);
    expect(record).toMatchObject({ ok: false, rateLimited: true });
  });
});
