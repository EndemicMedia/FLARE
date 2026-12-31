// START: runCli function
/**
 * The `flare` command line. Everything it touches is passed in; returns the exit
 * status.
 */
import { parseArgs } from 'node:util';
import { estimateCalls, planFlareDocument } from '../../packages/core/dist/index.js';
import { createToolContext } from '../tool/createToolContext.js';
import { readFlareText } from '../tool/readFlareText.js';
import { runFlare } from '../tool/runFlare.js';
import { cliUsage } from './cliUsage.js';
import { createStreamPrinter } from './createStreamPrinter.js';
import { readCliVariables } from './readCliVariables.js';

const options = {
  var: { type: 'string', multiple: true },
  'var-file': { type: 'string', multiple: true },
  json: { type: 'boolean' },
  estimate: { type: 'boolean' },
  'wait-all': { type: 'boolean' },
  stream: { type: 'boolean' },
  timeout: { type: 'string' },
  help: { type: 'boolean', short: 'h' }
};

export async function runCli({
  argv, env, stdout, stderr, readFile, signal,
  createRunContext = createToolContext
}) {
  let values;
  let input;
  let variables;
  let context;
  try {
    let positionals;
    ({ values, positionals } = parseArgs({ args: argv, options, allowPositionals: true }));
    if (values.help) {
      stdout.write(cliUsage);
      return 0;
    }
    if (positionals.length > 1) throw new Error('Give one command or text; put it in quotes.');
    const seconds = values.timeout === undefined ? undefined : Number(values.timeout);
    if (seconds !== undefined && !(seconds > 0)) throw new Error('--timeout takes a number of seconds above zero.');

    const fromStdin = positionals[0] === undefined || positionals[0] === '-';
    const stdinVariable = (values['var-file'] ?? []).some((entry) => entry.endsWith('=-'));
    if (fromStdin && stdinVariable) throw new Error('Standard input cannot be both the command and a variable.');
    const text = fromStdin ? await readFile('-') : positionals[0];
    if (!text.trim()) throw new Error('Nothing to run. See flare --help.');
    input = readFlareText(text);
    variables = await readCliVariables(values.var, values['var-file'], readFile);

    if (values.estimate) {
      const commands = input.spec
        ? [estimateCalls(input.spec)]
        : planFlareDocument(input.document).map((c) => (c.error ? { error: c.error.message } : c.estimate));
      const total = commands.reduce((sum, c) => sum + (c.total ?? 0), 0);
      stdout.write(values.json ? `${JSON.stringify({ total, commands })}\n` : `${total}\n`);
      return commands.some((c) => c.error) ? 2 : 0;
    }

    context = createRunContext(env);
    const signals = [signal, seconds && AbortSignal.timeout(seconds * 1000)].filter(Boolean);
    if (signals.length) context = { ...context, signal: AbortSignal.any(signals) };
    if (values['wait-all']) context = { ...context, stragglers: false };
  } catch (error) {
    stderr.write(`flare: ${error.message}\n`);
    return 2;
  }

  try {
    const onEvent = values.stream ? createStreamPrinter(stderr) : undefined;
    const outcome = await runFlare(input, context, { variables, onEvent });
    for (const warning of outcome.warnings) stderr.write(`warning: ${warning}\n`);
    stdout.write(`${values.json ? JSON.stringify(outcome.report, null, 2) : outcome.text}\n`);
    return outcome.ok ? 0 : 1;
  } catch (error) {
    stderr.write(`flare: ${error.message}\n`);
    return ['FlareParseError', 'FlareReferenceError', 'FlareBudgetError'].includes(error.name) ? 2 : 1;
  }
}
// END: runCli function
