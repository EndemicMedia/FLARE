// START: requestError function
/**
 * An error whose status, code and message are meant for the caller.
 */
export function requestError(status, code, message, details = {}) {
  return Object.assign(new Error(message), { expose: true, status, code, details });
}
// END: requestError function
