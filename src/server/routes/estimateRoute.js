// START: estimateRoute function
/**
 * POST /estimate: the most model calls a `command`, a `spec` or the commands of
 * a `text` can make, and whether the server's limits allow it. Calls nothing.
 */
import { readCommandInput } from '../../services/readCommandInput.js';
import { readRunOptions } from '../../services/readRunOptions.js';
import { planDocument } from '../../services/planDocument.js';
import { requestError } from '../../services/requestError.js';
import { sendError } from '../sendError.js';
import { httpStatus } from '../globals.js';
import { estimateCalls } from '../../../packages/core/dist/index.js';

export function estimateRoute(config) {
  return (req, res) => {
    try {
      const { text, options } = req.body ?? {};
      const { maxCalls, maxTotalCalls } = readRunOptions(options, config);

      if (text === undefined) {
        const estimate = estimateCalls(readCommandInput(req.body).spec);
        const limit = Math.min(maxCalls, maxTotalCalls);
        return res.status(httpStatus.OK).json({
          success: true,
          estimate,
          maxCalls: limit,
          allowed: estimate.total <= limit
        });
      }

      if (typeof text !== 'string') throw requestError(400, 'invalid_request', 'text must be a string.');
      const commands = planDocument(text, maxCalls).map(({ error, ...entry }) => (
        error ? { ...entry, error: error.message, code: error.code } : entry
      ));
      const total = commands.reduce((sum, entry) => sum + (entry.estimate?.total ?? 0), 0);
      const { maxCommandsPerDocument: maxCommands } = config;
      res.status(httpStatus.OK).json({
        success: true,
        commands,
        total,
        maxCalls,
        maxTotalCalls,
        maxCommands,
        allowed: total <= maxTotalCalls && commands.length <= maxCommands
      });
    } catch (error) {
      sendError(res, error);
    }
  };
}
// END: estimateRoute function
