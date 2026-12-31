// START: readRunOptions function
/**
 * The limits of one run: the server's, lowered by the `options` of the request.
 * A request can never raise them.
 */
import { requestError } from './requestError.js';

export function readRunOptions(options, config, kind = 'request') {
  const limits = {
    maxCalls: config.maxCallsPerCommand,
    maxTotalCalls: config.maxCallsPerRequest,
    concurrency: config.concurrency,
    timeoutMs: kind === 'image' ? config.imageTimeoutMs : config.requestTimeoutMs
  };
  if (options === undefined) return limits;

  const invalid = (message) => requestError(400, 'invalid_options', message);
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw invalid('options must be an object.');
  }
  for (const [name, value] of Object.entries(options)) {
    if (!Object.hasOwn(limits, name)) {
      throw invalid(`Unknown option: ${name}. Known options: ${Object.keys(limits).join(', ')}.`);
    }
    if (!Number.isInteger(value) || value < 1) throw invalid(`${name} must be a whole number above zero.`);
    limits[name] = Math.min(value, limits[name]);
  }
  return limits;
}
// END: readRunOptions function
