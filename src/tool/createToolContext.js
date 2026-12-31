// START: createToolContext function
/**
 * The context of the command line and MCP tools. The key and relay address come
 * from RELAY_API_KEY and RELAY_BASE_URL; without a key nothing can be asked.
 */
import { createContext } from '../../packages/core/dist/index.js';

export function createToolContext(env = process.env) {
  if (!env.RELAY_API_KEY) {
    throw new Error('RELAY_API_KEY is not set. Set it to your relay key (rk_...) in the environment.');
  }
  return createContext({ apiKey: env.RELAY_API_KEY, baseUrl: env.RELAY_BASE_URL });
}
// END: createToolContext function
