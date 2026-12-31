// START: examplesRoute function
/**
 * GET /examples: the example commands of @flare/core.
 */
import { examples } from '../../../packages/core/dist/index.js';

export function examplesRoute() {
  return (req, res) => res.json({ success: true, examples });
}
// END: examplesRoute function
