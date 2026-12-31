// START: createServerConfig function
/**
 * The server configuration with the limits of the environment applied.
 */
import { serverConfig } from './globals.js';
import { readPositiveInteger } from './readPositiveInteger.js';

const LIMITS = {
  maxCommandsPerDocument: 'MAX_COMMANDS_PER_DOCUMENT',
  maxCallsPerCommand: 'MAX_CALLS_PER_COMMAND',
  maxCallsPerRequest: 'MAX_CALLS_PER_REQUEST',
  concurrency: 'CONCURRENCY',
  maxRelayConcurrency: 'MAX_RELAY_CONCURRENCY',
  requestTimeoutMs: 'REQUEST_TIMEOUT_MS',
  imageTimeoutMs: 'IMAGE_TIMEOUT_MS',
  shutdownGraceMs: 'SHUTDOWN_GRACE_MS'
};

export function createServerConfig(env = process.env) {
  const limits = Object.entries(LIMITS).map(
    ([key, name]) => [key, readPositiveInteger(env, name, serverConfig[key])]
  );
  return {
    ...serverConfig,
    ...Object.fromEntries(limits),
    port: env.PORT || serverConfig.port,
    host: env.HOST || serverConfig.host
  };
}
// END: createServerConfig function
