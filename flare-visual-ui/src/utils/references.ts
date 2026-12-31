/**
 * `{$name}` in the text of a Prompt node: the result of the command named `name`.
 * Written `\{$name}`, it is that text itself.
 */
import type { Reference } from '@flare/core';

const WRITTEN = /(\\?)\{\$([A-Za-z_][A-Za-z0-9_-]*)\}/g;

/** The text the engine gets, and where it refers to other results. */
export function readReferences(written: string, field: Reference['in']): { text: string; refs: Reference[] } {
  const refs: Reference[] = [];
  let text = '';
  let copied = 0;
  for (const match of written.matchAll(WRITTEN)) {
    text += written.slice(copied, match.index);
    const reference = match[0].slice(match[1].length);
    if (!match[1]) refs.push({ name: match[2], in: field, start: text.length, end: text.length + reference.length });
    text += reference;
    copied = match.index + match[0].length;
  }
  return { text: text + written.slice(copied), refs };
}

/** The reverse: what the Prompt node shows for a parsed text. */
export function writeReferences(text: string, refs: Reference[] = [], field: Reference['in'] = 'prompt'): string {
  const real = new Set(refs.filter((r) => r.in === field).map((r) => r.start));
  return text.replace(WRITTEN, (match, slash: string, _name, at: number) =>
    real.has(at + slash.length) ? match : `${slash}\\${match.slice(slash.length)}`
  );
}
