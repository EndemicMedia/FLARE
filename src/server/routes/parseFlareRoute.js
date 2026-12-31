// START: parseFlareRoute function
/**
 * POST /parse-flare: validate a `command` or `spec` without running it. Returns
 * the flat form, the spec, the canonical text and the call estimate.
 */
import { readCommandInput } from '../../services/readCommandInput.js';
import { sendError } from '../sendError.js';
import { httpStatus } from '../globals.js';
import { parseFlareCommand, estimateCalls } from '../../../packages/core/dist/index.js';

export function parseFlareRoute() {
  return (req, res) => {
    try {
      const { spec, ast, command, printed } = readCommandInput(req.body);
      res.status(httpStatus.OK).json({
        success: true,
        command,
        parsed: parseFlareCommand(command),
        spec,
        printed,
        estimate: estimateCalls(spec),
        // Positions, only for a command sent as text.
        ...(ast && { ast })
      });
    } catch (error) {
      sendError(res, error);
    }
  };
}
// END: parseFlareRoute function
