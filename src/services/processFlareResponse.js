// START: processFlareResponse function
/**
 * Process text containing embedded FLARE commands.
 * Delegates to @flare/core for parsing, execution, and text replacement.
 *
 * Commands run in parallel under one limiter (`context.limiter`, else one of
 * `context.concurrency`); results keep the order of the text. Pass `report` to
 * collect one entry per command found, in text order. `limits` ({ maxCommands,
 * maxTotalCalls }) are checked before any request.
 * Rejects when a limit is exceeded or the context's signal is aborted.
 */
import {
  replaceFlareCommandsInText,
  executeFlareCommand,
  createContext,
  createLimiter,
  createAllowance,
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

  // What the estimate leaves of the request's limit is all recovery may use.
  const callAllowance = context.callAllowance
    ?? (Number.isFinite(maxTotalCalls) ? createAllowance(maxTotalCalls - estimate) : undefined);

  const outcomes = await Promise.all(plan.map(async ({ command, start, end, error }, index) => {
    const failed = (cause) => ({
      command,
      start,
      end,
      success: false,
      error: cause.message,
      ...(cause.code && { code: cause.code }),
      ...(cause.name === 'FlareApiError' && { status: cause.status }),
      cause
    });
    // A command that cannot run stays in the text.
    if (error) {
      console.error(`❌ Embedded command ${index + 1} was not run:`, error.message);
      return { entry: failed(error) };
    }
    context.signal?.throwIfAborted();
    try {
      const { result, modelResponses, operations, status, diagnostics, trace, usage } =
        await executeFlareCommand(command, { ...context, limiter, callAllowance });
      const entry = {
        command, start, end, success: true,
        result, modelResponses, operations, status, diagnostics, trace, usage
      };
      return { entry, replacement: result };
    } catch (cause) {
      context.signal?.throwIfAborted();
      console.error(`❌ Embedded command ${index + 1} failed:`, cause.message);
      return { entry: failed(cause), replacement: `[Error processing FLARE command: ${cause.message}]` };
    }
  }));

  report?.push(...outcomes.map((outcome) => outcome.entry));
  return replaceFlareCommandsInText(responseText, outcomes.map((outcome) => outcome.replacement));
}
// END: processFlareResponse function
