// START: processFlareResponse function
/**
 * Process text containing embedded FLARE commands.
 * Delegates to @flare/core for parsing, execution, and text replacement.
 *
 * Independent commands run in parallel under one limiter (`context.limiter`, else one of
 * `context.concurrency`); results keep the order of the text. Pass `report` to
 * collect one entry per command found, in text order. `{$name}` takes the result
 * of the command with `let:name`. `limits` ({ maxCommands,
 * maxTotalCalls }) are checked before any request.
 * Rejects when a limit is exceeded or the context's signal is aborted.
 */
import {
  executeFlareDocument,
  createContext,
  createLimiter,
  runDefaults,
} from '../../packages/core/dist/index.js';
import { planDocument } from './planDocument.js';
import { requestError } from './requestError.js';

export async function processFlareResponse(responseText, context = createContext(), report, limits = {}) {
  if (!responseText || typeof responseText !== 'string') {
    throw new Error('Invalid response text provided');
  }

  const plan = planDocument(responseText, context.maxCalls ?? runDefaults.maxCalls);
  if (plan.length === 0) return responseText;

  const { maxCommands = Infinity, maxTotalCalls = Infinity } = limits;
  if (plan.length > maxCommands) {
    const message = `The text holds ${plan.length} FLARE commands, more than the limit of ${maxCommands}`;
    throw requestError(400, 'too_many_commands', message, { found: plan.length, maxCommands });
  }
  const estimate = plan.reduce((sum, entry) => sum + (entry.estimate?.total ?? 0), 0);
  if (estimate > maxTotalCalls) {
    const message = `The text can make ${estimate} model calls, more than the limit of ${maxTotalCalls} per request`;
    throw requestError(400, 'budget_exceeded', message, { estimate, maxCalls: maxTotalCalls });
  }

  console.log(`📋 Found ${plan.length} FLARE command(s) in text`);
  const limiter = context.limiter ?? createLimiter(context.concurrency ?? runDefaults.concurrency);

  const { text, commands } = await executeFlareDocument(
    responseText,
    { ...context, limiter },
    { maxTotalCalls: Number.isFinite(maxTotalCalls) ? maxTotalCalls : Number.MAX_SAFE_INTEGER }
  );

  report?.push(...commands.map(({ command, start, end, name, success, execution, error, ran }, index) => {
    const where = { command, start, end, ...(name && { name }), success };
    if (success) {
      const { result, escalation, modelResponses, operations, status, diagnostics, trace, usage } = execution;
      return {
        ...where,
        result, ...(escalation && { escalation }), modelResponses, operations, status, diagnostics, trace, usage
      };
    }
    console.error(`❌ Embedded command ${index + 1} ${ran ? 'failed' : 'was not run'}:`, error.message);
    return {
      ...where,
      error: error.message,
      ...(error.code && { code: error.code }),
      ...(error.name === 'FlareApiError' && { status: error.status }),
      cause: error
    };
  }));

  return text;
}
// END: processFlareResponse function
