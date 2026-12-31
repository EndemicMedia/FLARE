// START: createServices function
/**
 * What all requests of one app share: the relay client and its cached model
 * lists, the server-wide call limiter, the answer cache of requests that ask
 * for it and the shutdown signal.
 */
import { setMaxListeners } from 'node:events';
import { createRelayClient, createLimiter, createMemoryCache } from '../../packages/core/dist/index.js';
import { createModelCatalog } from '../services/createModelCatalog.js';

export function createServices(context, config) {
  const client = createRelayClient({ provider: context.provider, httpClient: context.httpClient });
  const shutdown = new AbortController();
  setMaxListeners(0, shutdown.signal);
  return {
    client,
    catalog: createModelCatalog(client),
    relayLimiter: createLimiter(config.maxRelayConcurrency),
    cache: createMemoryCache(),
    shutdown
  };
}
// END: createServices function
