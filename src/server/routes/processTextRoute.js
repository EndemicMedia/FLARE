// START: processTextRoute function
/**
 * POST /process-text: replace the FLARE commands embedded in a text.
 */
import { processFlareResponse } from '../../services/processFlareResponse.js';
import { readRunOptions } from '../../services/readRunOptions.js';
import { createRunLimiter } from '../../services/createRunLimiter.js';
import { runSettings } from '../../services/runSettings.js';
import { requestError } from '../../services/requestError.js';
import { sumUsage } from '../../services/sumUsage.js';
import { requestSignal } from '../requestSignal.js';
import { sendError } from '../sendError.js';
import { httpStatus } from '../globals.js';

export function processTextRoute(context, config, services) {
  return async (req, res) => {
    try {
      const { text, options } = req.body ?? {};
      if (!text || typeof text !== 'string' || text.trim() === '') {
        throw requestError(
          400,
          'invalid_request',
          'Missing or invalid text. Please provide text containing FLARE commands.'
        );
      }
      const limits = readRunOptions(options, config);
      const signal = requestSignal(res, [context.signal, services.shutdown.signal], limits.timeoutMs);

      const report = [];
      const processedText = await processFlareResponse(
        text,
        {
          ...context,
          ...runSettings(limits, services),
          signal,
          maxCalls: limits.maxCalls,
          limiter: createRunLimiter(services.relayLimiter, limits.concurrency)
        },
        report,
        { maxCommands: config.maxCommandsPerDocument, maxTotalCalls: limits.maxTotalCalls }
      );
      const commands = report.map(({ cause, ...entry }) => entry);
      const degraded = report.some((entry) => !entry.success || entry.status === 'degraded');
      const body = {
        originalText: text,
        processedText,
        commands,
        status: degraded ? 'degraded' : 'ok',
        usage: sumUsage(commands.map((entry) => entry.usage))
      };

      if (report.length > 0 && report.every((entry) => !entry.success)) {
        // A relay or server failure outranks commands that were simply refused.
        const failed = report.find((entry) => entry.status !== undefined);
        if (failed) return sendError(res, failed.cause, body);
        const [{ error, code }] = report;
        return res.status(httpStatus.BAD_REQUEST).json({ success: false, error, code, ...body });
      }

      res.status(httpStatus.OK).json({ success: true, ...body, timestamp: new Date().toISOString() });
    } catch (error) {
      if (res.destroyed) return;
      sendError(res, error);
    }
  };
}
// END: processTextRoute function
