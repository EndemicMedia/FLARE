// START: runSettings function
/**
 * What the `options` of a request add to the run context, besides its limits.
 */
export function runSettings({ stragglers, cache }, services) {
  return {
    ...(stragglers !== undefined && { stragglers }),
    ...(cache && { cache: services.cache })
  };
}
// END: runSettings function
