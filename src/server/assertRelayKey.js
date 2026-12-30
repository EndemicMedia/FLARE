// START: assertRelayKey function
/**
 * Fail fast at startup: without a key the backend cannot call the relay.
 */
export function assertRelayKey(env = process.env) {
  if (!env.RELAY_API_KEY) {
    throw new Error('RELAY_API_KEY is not set. Copy .env.example to .env and add your relay key (rk_...).');
  }
}
// END: assertRelayKey function
