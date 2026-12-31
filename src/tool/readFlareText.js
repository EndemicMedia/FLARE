// START: readFlareText function
/**
 * Whether a text is one command (`spec`) or a document with commands in it
 * (`document`). Throws FlareParseError when it holds no valid command.
 */
import { findFlareCommands, parseFlare, toFlareSpec } from '../../packages/core/dist/index.js';

export function readFlareText(text) {
  const trimmed = text.trim();
  const found = findFlareCommands(trimmed);
  const whole = found.length === 1 && found[0].start === 0 && found[0].end === trimmed.length;
  if (found.length === 0 || whole) return { spec: toFlareSpec(parseFlare(trimmed)) };
  return { document: text };
}
// END: readFlareText function
