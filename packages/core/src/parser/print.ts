/**
 * Write a command from data, escaped so that it parses back to the same spec.
 */
import type { FlareSpecInput } from '../types/index.js';
import { escapeFlarePrompt } from './escape.js';
import { toFlareSpec } from './spec.js';

/** The grammar takes no exponent notation, so a tiny number is written out in full. */
function decimal(value: number): string {
  const [mantissa, exponent] = String(value).split('e-');
  return exponent === undefined
    ? mantissa
    : `0.${'0'.repeat(Number(exponent) - 1)}${mantissa.replace('.', '')}`;
}

/**
 * Build one command. `model` is written only when given. Throws FlareParseError
 * for anything the grammar cannot express.
 *
 * ```ts
 * printFlare({ model: ['auto', 'auto'], operations: [{ name: 'vote' }], prompt: 'Hi' })
 * // { flare model:auto,auto vote `Hi` }
 * ```
 */
export function printFlare(input: FlareSpecInput): string {
  const spec = toFlareSpec(input);
  const parts = ['flare'];
  if (input.model) parts.push(`model:${spec.model.join(',')}`);
  if (spec.temp !== undefined) parts.push(`temp:${decimal(spec.temp)}`);
  if (spec.maxTokens !== undefined) parts.push(`max:${spec.maxTokens}`);
  if (spec.system !== undefined) parts.push(`system:\`${escapeFlarePrompt(spec.system)}\``);
  if (spec.strict) parts.push('strict');
  for (const { name, model } of spec.operations) parts.push(model ? `${name}:${model}` : name);
  return `{ ${parts.join(' ')} \`${escapeFlarePrompt(spec.prompt)}\` }`;
}
