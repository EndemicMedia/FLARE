// START: readCommandInput function
/**
 * The one command of a request body: `command` (FLARE text) or `spec` (the same
 * as data). Throws FlareParseError when it is not a valid command.
 */
import { parseFlare, printFlare, toFlareSpec } from '../../packages/core/dist/index.js';
import { requestError } from './requestError.js';

export function readCommandInput(body) {
  const { command, spec } = body ?? {};

  if (command !== undefined && spec !== undefined) {
    throw requestError(400, 'invalid_request', 'Send either a command or a spec, not both.');
  }
  if (spec !== undefined) {
    if (!spec || typeof spec !== 'object' || Array.isArray(spec)) {
      throw requestError(400, 'invalid_request', 'spec must be an object.');
    }
    const checked = toFlareSpec(spec);
    // Printed from the input, so `model:` appears only when it was given.
    const printed = printFlare(spec);
    return { run: checked, spec: checked, command: printed, printed };
  }
  if (!command || typeof command !== 'string' || command.trim() === '') {
    throw requestError(
      400,
      'invalid_request',
      'Missing or invalid FLARE command. Please provide a valid command string.'
    );
  }
  // Parsed as sent, so error positions point into the caller's string.
  const ast = parseFlare(command);
  const filled = toFlareSpec(ast);
  const { model, ...rest } = filled;
  const printed = printFlare(ast.params.some((param) => param.key === 'model') ? filled : rest);
  return { run: command, spec: filled, ast, command: command.trim(), printed };
}
// END: readCommandInput function
