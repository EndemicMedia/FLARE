// START: planDocument function
/**
 * Every FLARE command of a text, in order, parsed and costed before anything
 * runs. A command that may not run carries the `error` instead of an estimate.
 */
import { findFlareCommands, parseFlare, estimateCalls, FlareBudgetError } from '../../packages/core/dist/index.js';

export function planDocument(text, maxCalls) {
  return findFlareCommands(text).map(({ start, end, text: command }) => {
    try {
      const estimate = estimateCalls(parseFlare(command));
      if (maxCalls !== undefined && estimate.total > maxCalls) {
        throw new FlareBudgetError(estimate.total, maxCalls);
      }
      return { command, start, end, estimate };
    } catch (error) {
      return { command, start, end, error };
    }
  });
}
// END: planDocument function
