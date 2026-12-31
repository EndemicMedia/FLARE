/**
 * Batch parsing utilities — extract, count, and check for FLARE commands in text.
 *
 * Text inside a fenced code block is not scanned, and `\{ flare` is literal.
 */
import type { ParsedFlareCommand } from '../types/index.js';
import { patterns } from './patterns.js';
import { parseFlareCommand } from './parseFlare.js';
import { createScanReader, scanCommand, type ScanReader } from './scanner.js';
import { matchingBraces } from './braces.js';

export interface FlareCommandMatch {
  /** Offset of the command in the text. */
  start: number;
  /** Offset just past it. */
  end: number;
  text: string;
}

/** Offset just past the fenced block opened by `fence`, or the end of the text. */
function afterFence(text: string, from: number, fence: string): number {
  const closing = new RegExp(`^ {0,3}${fence[0]}{${fence.length},}[ \\t]*\\r?$`, 'gm');
  closing.lastIndex = from;
  return closing.exec(text) ? closing.lastIndex : text.length;
}

function isEscaped(text: string, at: number): boolean {
  let backslashes = 0;
  while (text[at - 1 - backslashes] === '\\') backslashes++;
  return backslashes % 2 === 1;
}

/**
 * Locate every FLARE command in a text. A command that contains another one is
 * reported as a whole (and then fails to parse), so the inner one never runs.
 */
export function findFlareCommands(text: string): FlareCommandMatch[] {
  if (!text || typeof text !== 'string') return [];
  const found: FlareCommandMatch[] = [];
  // A command opening, or the opening line of a fence (no backtick after ```).
  const next = /\{\s*flare\s|^ {0,3}(```+(?=[^`\n]*$)|~~~+).*$/gm;
  let braces: Map<number, number> | undefined;
  // Made after the first failure: well-formed commands never overlap.
  let reader: ScanReader | undefined;
  // The next backtick and the next opening, moved forward only.
  let backtick = -1;
  let inside = -1;
  const openings = new RegExp(patterns.flareStart, 'g');

  let opening: RegExpExecArray | null;
  while ((opening = next.exec(text))) {
    const [match, fence] = opening;
    const start = opening.index;
    if (fence) {
      next.lastIndex = afterFence(text, start + match.length + 1, fence);
      continue;
    }
    if (isEscaped(text, start)) continue;

    const scanned = scanCommand(text, start, reader);
    let end = scanned.ok ? scanned.end : -1;

    if (end === -1) {
      reader ??= createScanReader(text);
      braces ??= matchingBraces(text);
      const close = braces.get(start);
      if (close === undefined) continue;
      if (backtick <= start) {
        const at = text.indexOf('`', start + 1);
        backtick = at === -1 ? text.length : at;
      }
      if (inside <= start) {
        openings.lastIndex = start + 1;
        inside = openings.exec(text)?.index ?? text.length;
      }
      // Only a nested attempt is consumed; other malformed text stays text.
      if (inside > close || backtick > close) continue;
      end = close + 1;
    }

    found.push({ start, end, text: text.slice(start, end) });
    next.lastIndex = end;
  }
  return found;
}

/**
 * Extract all FLARE command strings from text.
 * Returns raw command strings (not yet parsed).
 */
export function extractFlareCommands(text: string): string[] {
  return findFlareCommands(text).map((match) => match.text);
}

/**
 * Extract and parse all FLARE commands from text.
 * Commands that fail to parse are skipped; `_index` is the position among all
 * commands in the text, which is what replaceFlareCommandsInText expects.
 */
export function extractAndParseFlareCommands(text: string): ParsedFlareCommand[] {
  const commandStrings = extractFlareCommands(text);
  const parsed: ParsedFlareCommand[] = [];

  for (let i = 0; i < commandStrings.length; i++) {
    try {
      const result = parseFlareCommand(commandStrings[i]);
      result._originalText = commandStrings[i];
      result._index = i;
      parsed.push(result);
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : String(error);
      console.error(`Error parsing FLARE command ${i + 1}: ${msg}`);
    }
  }

  return parsed;
}

/** Count FLARE commands in text. */
export function countFlareCommands(text: string): number {
  return findFlareCommands(text).length;
}

/** Check if text contains any FLARE commands. */
export function hasFlareCommands(text: string): boolean {
  return findFlareCommands(text).length > 0;
}

/**
 * Replace FLARE commands in text with their results. `commandResults[i]` belongs
 * to the i-th command; an undefined (or missing) entry leaves it in place, null
 * removes it.
 */
export function replaceFlareCommandsInText(
  originalText: string,
  commandResults: Array<string | number | null | undefined>
): string {
  if (!originalText || typeof originalText !== 'string') return originalText;
  if (!Array.isArray(commandResults) || commandResults.length === 0) return originalText;

  const parts: string[] = [];
  let copied = 0;
  findFlareCommands(originalText).forEach((match, i) => {
    const result = commandResults[i];
    if (result === undefined) return;
    parts.push(originalText.slice(copied, match.start), String(result ?? ''));
    copied = match.end;
  });
  parts.push(originalText.slice(copied));
  return parts.join('');
}
