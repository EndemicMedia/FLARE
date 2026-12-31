/**
 * `{$name}` replaced by a value. Values are inserted as plain text into the
 * parsed command: they are never parsed, so they cannot add parameters,
 * commands or further references.
 */
import type { FlareSpec, Reference } from '../types/index.js';
import { FlareReferenceError } from './errors.js';

export function resolveReferences(spec: FlareSpec, variables: Readonly<Record<string, string>> = {}): FlareSpec {
  if (!spec.refs?.length) return spec;
  const resolve = (value: string, field: Reference['in']) => {
    let out = '';
    let copied = 0;
    for (const ref of spec.refs!) {
      if (ref.in !== field) continue;
      if (!Object.prototype.hasOwnProperty.call(variables, ref.name)) {
        const message = `Nothing is named ${ref.name}: {$${ref.name}} needs a command with let:${ref.name} in the same document`;
        throw new FlareReferenceError('unknown_reference', ref.name, message);
      }
      out += value.slice(copied, ref.start) + variables[ref.name];
      copied = ref.end;
    }
    return out + value.slice(copied);
  };
  const { refs, ...rest } = spec;
  return {
    ...rest,
    prompt: resolve(spec.prompt, 'prompt'),
    ...(spec.system === undefined ? {} : { system: resolve(spec.system, 'system') }),
  };
}
