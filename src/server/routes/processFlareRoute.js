// START: processFlareRoute function
/**
 * POST /process-flare: run one command. Body: `command` or `spec`, optional
 * `options` (maxCalls, concurrency, timeoutMs, stragglers, cache), `variables`
 * for `{$name}` and `stream` for progress events.
 */
import { processFlareCommand } from '../../services/processFlareCommand.js';
import { readCommandInput } from '../../services/readCommandInput.js';
import { readRunOptions } from '../../services/readRunOptions.js';
import { createRunLimiter } from '../../services/createRunLimiter.js';
import { runSettings } from '../../services/runSettings.js';
import { readVariables } from '../../services/readVariables.js';
import { createEventStream } from '../createEventStream.js';
import { describeError } from '../describeError.js';
import { requestSignal } from '../requestSignal.js';
import { sendError } from '../sendError.js';
import { httpStatus } from '../globals.js';
import { estimateCalls, FlareBudgetError, FlareReferenceError } from '../../../packages/core/dist/index.js';

export function processFlareRoute(context, config, services) {
  return async (req, res) => {
    const answered = [];
    let events;
    try {
      const { run, spec, command } = readCommandInput(req.body);
      const limits = readRunOptions(req.body.options, config);
      // Refused here so that a stream is never opened for a run that cannot start.
      const maxCalls = Math.min(limits.maxCalls, limits.maxTotalCalls);
      const variables = readVariables(req.body.variables);
      const missing = spec.refs?.find(({ name }) => !Object.hasOwn(variables ?? {}, name));
      if (missing) {
        const { name } = missing;
        throw new FlareReferenceError('unknown_reference', name,
          `{$${name}} has no value: send it in variables, or the whole text to /process-text`);
      }
      const { total } = estimateCalls(spec);
      if (total > maxCalls) throw new FlareBudgetError(total, maxCalls);

      const signal = requestSignal(res, [context.signal, services.shutdown.signal], limits.timeoutMs);
      if (req.body.stream === true) events = createEventStream(res);

      const execution = await processFlareCommand(run, {
        ...context,
        ...runSettings(limits, services),
        ...(variables && { variables }),
        signal,
        maxCalls,
        limiter: createRunLimiter(services.relayLimiter, limits.concurrency),
        onEvent: (event) => {
          context.onEvent?.(event);
          if (event.type === 'model-end') answered[event.index] = event.response;
          if (event.type !== 'run-end' && event.type !== 'run-error') events?.send(event.type, event);
        }
      });

      const body = { success: true, command, ...execution };
      if (!events) return res.status(httpStatus.OK).json(body);
      events.send('result', body);
      events.end();
    } catch (error) {
      // Nobody is left to answer.
      if (res.destroyed) return;
      // What each model said, when the failure came after they were asked.
      const details = answered.length ? { modelResponses: answered } : {};
      if (!events) return sendError(res, error, details);
      events.send('error', { ...describeError(error).body, ...details });
      events.end();
    }
  };
}
// END: processFlareRoute function
