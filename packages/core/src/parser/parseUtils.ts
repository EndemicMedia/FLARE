/**
 * Batch parsing utilities — extract, count, and check for FLARE commands in text.
 */
import type { ParsedFlareCommand } from '../types/index.js';
import { patterns } from './patterns.js';
import { parseFlareCommand } from './parseFlare.js';
import { closingBrace } from './braces.js';

export interface FlareCommandMatch {
  /** Offset of the command in the text. */
  start: number;
  /** Offset just past it. */
  end: number;
  text: string;
}

/**
 * Locate every FLARE command in a text. A command that contains another one is
 * reported as a whole (and then fails to parse), so the inner one never runs.
 */
export function findFlareCommands(text: string): FlareCommandMatch[] {
  if (!text || typeof text !== 'string') return [];
  const found: FlareCommandMatch[] = [];
  const openings = new RegExp(patterns.flareStart.source, 'g');
  const wellFormed = new RegExp(patterns.flareGlobal.source, 'y');

  let opening: RegExpExecArray | null;
  while ((opening = openings.exec(text))) {
    const start = opening.index;
    wellFormed.lastIndex = start;
    let end = wellFormed.test(text) ? wellFormed.lastIndex : -1;

    if (end === -1) {
      const close = closingBrace(text, start);
      if (close === -1) continue;
      const inner = text.slice(start + 1, close);
      // Only a nested attempt is consumed; other malformed text stays text.
      if (!patterns.flareStart.test(inner) || !inner.includes('`')) continue;
      end = close + 1;
    }

    found.push({ start, end, text: text.slice(start, end) });
    openings.lastIndex = end;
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

  const matches = findFlareCommands(originalText);
  let processedText = originalText;

  // From the end, so earlier offsets stay valid.
  for (let i = matches.length - 1; i >= 0; i--) {
    const result = commandResults[i];
    if (result === undefined) continue;
    processedText =
      processedText.slice(0, matches[i].start) + String(result ?? '') + processedText.slice(matches[i].end);
  }

  return processedText;
}
