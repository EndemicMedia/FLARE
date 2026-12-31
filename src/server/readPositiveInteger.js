// START: readPositiveInteger function
/**
 * A whole number above zero from the environment, or `fallback` when unset.
 * Anything else stops the server rather than silently lifting a limit.
 */
export function readPositiveInteger(env, name, fallback) {
  const value = env[name];
  if (value === undefined || value === '') return fallback;
  const number = Number(value);
  // Timers take at most 2^31 - 1 milliseconds.
  if (!/^\d+$/.test(value) || number < 1 || number > 2_147_483_647) {
    throw new Error(`${name} must be a whole number from 1 to 2147483647, got "${value}"`);
  }
  return number;
}
// END: readPositiveInteger function
