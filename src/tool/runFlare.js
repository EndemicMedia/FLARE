// START: runFlare function
/**
 * Run one command (`spec`) or the commands of a `document` for a tool caller.
 * Returns the text to hand back, whether every command succeeded, the warnings
 * and the full report.
 */
import { executeFlareCommand, executeFlareDocument } from '../../packages/core/dist/index.js';

const warningsOf = (execution) => execution.diagnostics
  .filter((d) => d.severity === 'warning')
  .map((d) => d.message);

export async function runFlare({ spec, document }, context, { variables, onEvent } = {}) {
  const run = { ...context, ...(onEvent && { onEvent }) };
  if (spec) {
    const execution = await executeFlareCommand(spec, run, { variables });
    const { result, status, usage } = execution;
    return { text: result, ok: true, status, warnings: warningsOf(execution), usage, report: execution };
  }
  if (variables && Object.keys(variables).length > 0) {
    throw new Error('Variables work with a single command; in a document, name a command with let: instead.');
  }
  const { text, commands, status, usage } = await executeFlareDocument(document, run, onEvent ? { onEvent } : {});
  const warnings = commands.flatMap((c, i) => (c.success
    ? warningsOf(c.execution)
    : [c.error.message]).map((message) => `Command ${i + 1}: ${message}`));
  const report = {
    text,
    status,
    usage,
    commands: commands.map(({ error, ...entry }) => (
      error ? { ...entry, error: error.message, code: error.code } : entry
    ))
  };
  return { text, ok: commands.every((c) => c.success), status, warnings, usage, report };
}
// END: runFlare function
