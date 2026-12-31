// START: planDocument function
/**
 * Every FLARE command of a text, in order, parsed and costed before anything
 * runs. A command that may not run carries the `error` instead of an estimate:
 * a parse, budget or reference error.
 */
import { planFlareDocument } from '../../packages/core/dist/index.js';

export function planDocument(text, maxCalls) {
  return planFlareDocument(text, { maxCalls }).map(({ command, start, end, estimate, error }) => (
    error ? { command, start, end, error } : { command, start, end, estimate }
  ));
}
// END: planDocument function
