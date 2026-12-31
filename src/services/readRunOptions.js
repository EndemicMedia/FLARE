// START: readRunOptions function
/**
 * The limits of one run: the server's, lowered by the `options` of the request.
 * A request can never raise them. A run may also set `stragglers` (false or
 * { quorum, graceMs }) and `cache: true`, which are returned only when set.
 */
import { requestError } from './requestError.js';
import { readStragglers } from './readStragglers.js';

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
  const settings = kind === 'request' ? ['stragglers', 'cache'] : [];
  for (const [name, value] of Object.entries(options)) {
    if (settings.includes(name)) {
      if (name === 'stragglers') limits.stragglers = readStragglers(value);
      else if (typeof value !== 'boolean') throw invalid('cache must be true or false.');
      else if (value) limits.cache = true;
      continue;
    }
    if (!Object.hasOwn(limits, name)) {
      const known = [...Object.keys(limits), ...settings.filter((s) => !Object.hasOwn(limits, s))];
      throw invalid(`Unknown option: ${name}. Known options: ${known.join(', ')}.`);
    }
    if (!Number.isInteger(value) || value < 1) throw invalid(`${name} must be a whole number above zero.`);
    limits[name] = Math.min(value, limits[name]);
  }
  return limits;
}
// END: readRunOptions function
