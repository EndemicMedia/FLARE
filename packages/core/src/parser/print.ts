/**
 * Write a command from data, escaped so that it parses back to the same spec.
 */
import type { FlareSpecInput, Reference } from '../types/index.js';
import { escapeFlarePrompt } from './escape.js';
import { toFlareSpec } from './spec.js';

/** The grammar takes no exponent notation, so a tiny number is written out in full. */
function decimal(value: number): string {
  const [mantissa, exponent] = String(value).split('e-');
  return exponent === undefined
    ? mantissa
    : `0.${'0'.repeat(Number(exponent) - 1)}${mantissa.replace('.', '')}`;
}

/** Escape everything but the references. */
function text(value: string, refs: Reference[] = []): string {
  let out = '';
  let copied = 0;
  for (const { start, end } of refs) {
    out += escapeFlarePrompt(value.slice(copied, start)) + value.slice(start, end);
    copied = end;
  }
  return out + escapeFlarePrompt(value.slice(copied));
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
  const refs = (field: Reference['in']) => spec.refs?.filter((r) => r.in === field);
  if (spec.name !== undefined) parts.push(`let:${spec.name}`);
  if (spec.first) parts.push(`first:${spec.first.join(',')}`);
  if (spec.check !== undefined) parts.push(`check:${spec.check}`);
  if (input.model) parts.push(`model:${spec.model.join(',')}`);
  if (spec.temp !== undefined) parts.push(`temp:${decimal(spec.temp)}`);
  if (spec.maxTokens !== undefined) parts.push(`max:${spec.maxTokens}`);
  if (spec.system !== undefined) parts.push(`system:\`${text(spec.system, refs('system'))}\``);
  if (spec.strict) parts.push('strict');
  if (spec.exact) parts.push('exact');
  for (const { name, model } of spec.operations) parts.push(model ? `${name}:${model}` : name);
  return `{ ${parts.join(' ')} \`${text(spec.prompt, refs('prompt'))}\` }`;
}
