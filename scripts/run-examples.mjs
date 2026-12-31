#!/usr/bin/env node
/**
 * Run the examples of @flare/core against the relay. This sends real requests.
 *
 *   npm run build:core
 *   node --env-file=.env scripts/run-examples.mjs [options]
 *
 *   --list               list the examples and their call bounds; sends nothing
 *   --only a,b           run these examples (ids)
 *   --models x,y         run each example once per model id, with every model of
 *                        the command (operations included) replaced by it
 *   --out file.json      also write the results as JSON
 *   --concurrency n      model calls in flight within one example (default 4)
 *
 * The key is read from RELAY_API_KEY (RELAY_BASE_URL overrides the address).
 * Behind an HTTP proxy, add the Node flag --use-env-proxy. Runs are sequential
 * and stop at the first rate limit.
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const RATE_LIMITS = new Set(['rate_limited', 'daily_cap_exceeded', 'http_429']);
const limited = (e) => !!e && (RATE_LIMITS.has(e.errorCode ?? e.code) || e.status === 429);

export function parseArgs(argv) {
  const args = { list: false, only: [], models: [], out: undefined, concurrency: undefined };
  const list = (value) => value.split(',').map((v) => v.trim()).filter(Boolean);
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === '--list') {
      args.list = true;
      continue;
    }
    const value = argv[++i];
    if (value === undefined) throw new Error(`${flag} needs a value`);
    if (flag === '--only') args.only = list(value);
    else if (flag === '--models') args.models = list(value);
    else if (flag === '--out') args.out = value;
    else if (flag === '--concurrency') {
      args.concurrency = Number(value);
      if (!Number.isInteger(args.concurrency) || args.concurrency < 1) {
        throw new Error('--concurrency must be a whole number above 0');
      }
    } else throw new Error(`Unknown option ${flag}`);
  }
  return args;
}

/** The same command with every model, operations included, replaced by `model`. */
export function withModel(spec, model) {
  return {
    ...spec,
    model: spec.model.map(() => model),
    operations: spec.operations.map((o) => (o.model ? { ...o, model } : o)),
  };
}

export function selectExamples(examples, only) {
  if (!only.length) return [...examples];
  return only.map((id) => {
    const found = examples.find((e) => e.id === id);
    if (!found) throw new Error(`No example "${id}"`);
    return found;
  });
}

/** Run one example and flatten what matters into a plain record. */
export async function runExample(core, context, example, model, options = {}) {
  const spec = core.parseFlare(example.command);
  const command = model ? withModel(spec, model) : spec;
  const record = { id: example.id, ...(model ? { model } : {}) };
  const started = Date.now();
  const seconds = () => Math.round((Date.now() - started) / 100) / 10;
  try {
    const run = await core.executeFlareCommand(command, context, options);
    return {
      ...record,
      ok: true,
      rateLimited: [...run.modelResponses, ...run.operations].some(limited),
      status: run.status,
      seconds: seconds(),
      calls: run.usage.calls,
      tokens: run.usage.tokens,
      answeredBy: run.trace.map((t) => ({
        step: t.operation ?? 'model',
        asked: t.model,
        answeredBy: t.answeredBy,
        ok: t.ok,
        ...(t.errorCode ? { errorCode: t.errorCode } : {}),
        seconds: Math.round(t.durationMs / 100) / 10,
      })),
      diagnostics: run.diagnostics.map((d) => `${d.code}: ${d.message}`),
      choices: run.operations.filter((o) => o.choice).map((o) => o.choice),
      answers: run.modelResponses.map((r) => ({ asked: r.model, answeredBy: r.answeredBy, text: r.response })),
      result: run.result,
    };
  } catch (error) {
    return {
      ...record,
      ok: false,
      rateLimited: limited(error),
      seconds: seconds(),
      error: `${error.code ?? error.name}: ${error.message}`,
    };
  }
}

function report(record) {
  const head = `=== ${record.id}${record.model ? ` [${record.model}]` : ''}`;
  if (!record.ok) return `${head}\nFAILED after ${record.seconds}s: ${record.error}`;
  const who = record.answeredBy
    .map((c) => `${c.step}=${c.answeredBy ?? `FAILED(${c.errorCode ?? '?'})`}`)
    .join(', ');
  return [
    `${head}\n${record.status}, ${record.calls} calls, ${record.tokens} tokens, ${record.seconds}s: ${who}`,
    ...record.diagnostics.map((d) => `- ${d}`),
    record.result,
  ].join('\n');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const core = await import('../packages/core/dist/index.js').catch((error) => {
    throw new Error(`Build the core first (npm run build:core): ${error.message}`);
  });
  const selected = selectExamples(core.examples, args.only);

  if (args.list) {
    for (const e of selected) {
      console.log(`${e.id.padEnd(22)} ${e.category.padEnd(8)} <=${core.estimateCalls(e.command).total} calls  ${e.title}`);
    }
    return;
  }

  if (!process.env.RELAY_API_KEY) throw new Error('Set RELAY_API_KEY (or use --list)');
  const context = core.createContext({ apiKey: process.env.RELAY_API_KEY });
  const options = args.concurrency ? { concurrency: args.concurrency } : {};
  const records = [];
  let failed = 0;

  runs: for (const model of args.models.length ? args.models : [undefined]) {
    for (const example of selected) {
      const record = await runExample(core, context, example, model, options);
      records.push(record);
      if (!record.ok) failed++;
      console.log(`${report(record)}\n`);
      if (args.out) writeFileSync(args.out, JSON.stringify(records, null, 2));
      if (record.rateLimited) {
        console.error('Rate limited: stopping.');
        process.exitCode = 2;
        break runs;
      }
    }
  }

  console.error(`${records.length} run(s), ${failed} failed.`);
  if (failed) process.exitCode ||= 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
