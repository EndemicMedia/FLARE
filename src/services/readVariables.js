// START: readVariables function
/**
 * `variables` of a request body: the values of `{$name}`, all strings. They are
 * inserted as plain text and never parsed.
 */
import { requestError } from './requestError.js';

export function readVariables(variables) {
  if (variables === undefined) return undefined;
  if (!variables || typeof variables !== 'object' || Array.isArray(variables)
    || Object.values(variables).some((value) => typeof value !== 'string')) {
    throw requestError(400, 'invalid_request', 'variables must be an object of strings.');
  }
  return variables;
}
// END: readVariables function
