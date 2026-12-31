// START: readStragglers function
/**
 * `options.stragglers` of a request: false to wait for every model, or when a
 * `vote`, `sum` or `exp` may go on without the rest.
 */
import { requestError } from './requestError.js';

export function readStragglers(value) {
  if (value === false) return false;
  const known = { quorum: 1, graceMs: 0 };
  const valid = value && typeof value === 'object' && !Array.isArray(value)
    && Object.entries(value).every(
      ([name, n]) => Object.hasOwn(known, name) && Number.isInteger(n) && n >= known[name]
    );
  if (!valid) {
    throw requestError(400, 'invalid_options',
      'stragglers must be false or { quorum, graceMs }: quorum a whole number above zero, graceMs zero or more.');
  }
  return { ...value };
}
// END: readStragglers function
