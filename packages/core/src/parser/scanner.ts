/**
 * The lexical shape of one command, shared by the parser and document scanning.
 *
 *   { flare  param*  `prompt` }
 */
export interface RawString {
  /** Between the backticks, escapes untouched. */
  raw: string;
  /** Offset of the opening backtick. */
  start: number;
  /** Offset just past the closing backtick. */
  end: number;
}

export interface RawParam {
  start: number;
  end: number;
  /** The word as written, up to a backtick. */
  word: string;
  /** Set for `key:` followed by a backtick string. */
  string?: RawString;
}

export type ScanResult =
  | { ok: true; params: RawParam[]; prompt: RawString; end: number }
  | { ok: false; code: 'syntax' | 'unterminated_string' | 'missing_prompt'; at: number };

// Sticky patterns: each is tried at one offset, so scanning stays linear.
const OPENING = /\{\s*flare\s+/y;
const SPACE = /\s*/y;
const WORD = /[^\s`{}]+/y;
const STRING = /`((?:\\[\s\S]|[^\\`])*)`/y;

function skipSpace(text: string, at: number): number {
  SPACE.lastIndex = at;
  SPACE.test(text);
  return SPACE.lastIndex;
}

function readString(text: string, at: number): RawString | null {
  STRING.lastIndex = at;
  const match = STRING.exec(text);
  return match ? { raw: match[1], start: at, end: STRING.lastIndex } : null;
}

/** How a scan finds where a string or a run of spaces ends. */
export interface ScanReader {
  string(text: string, at: number): RawString | null;
  space(text: string, at: number): number;
}

const directReader: ScanReader = { string: readString, space: skipSpace };

/**
 * A reader for scanning many openings of one text. Unfinished commands can all
 * end in the same string or run of spaces, so each is read once: one backward
 * pass finds the closing backtick for every offset.
 */
export function createScanReader(text: string): ScanReader {
  const { length } = text;
  /** The first unescaped backtick at or after each offset, or -1. */
  const closing = new Int32Array(length + 2).fill(-1);
  for (let i = length - 1; i >= 0; i--) {
    closing[i] = text[i] === '`' ? i : closing[text[i] === '\\' ? i + 2 : i + 1];
  }
  const spaces = new Map<number, number>();

  return {
    string(_, at) {
      const close = text[at] === '`' ? closing[at + 1] : -1;
      return close === -1 ? null : { raw: text.slice(at + 1, close), start: at, end: close + 1 };
    },
    space(_, at) {
      let end = spaces.get(at);
      if (end === undefined) spaces.set(at, (end = skipSpace(text, at)));
      return end;
    },
  };
}

/** Scan a command whose `{` is at `start`. */
export function scanCommand(text: string, start: number, reader: ScanReader = directReader): ScanResult {
  OPENING.lastIndex = start;
  if (!OPENING.test(text)) return { ok: false, code: 'syntax', at: start };
  let at = OPENING.lastIndex;
  const params: RawParam[] = [];

  for (;;) {
    at = reader.space(text, at);
    if (text[at] === '`') break;

    WORD.lastIndex = at;
    const match = WORD.exec(text);
    if (!match) return { ok: false, code: at >= text.length || text[at] === '}' ? 'missing_prompt' : 'syntax', at };
    const word = match[0];
    const param: RawParam = { start: at, end: WORD.lastIndex, word };
    at = WORD.lastIndex;

    if (text[at] === '`' && word.indexOf(':') === word.length - 1) {
      const value = reader.string(text, at);
      if (!value) return { ok: false, code: 'unterminated_string', at };
      // Before the closing brace it is the prompt, and the parameter has no value.
      if (word === 'system:' || text[reader.space(text, value.end)] !== '}') {
        param.string = value;
        param.end = at = value.end;
      }
    }
    params.push(param);
  }

  const prompt = reader.string(text, at);
  if (!prompt) return { ok: false, code: 'unterminated_string', at };
  at = reader.space(text, prompt.end);
  if (text[at] !== '}') return { ok: false, code: 'syntax', at };
  return { ok: true, params, prompt, end: at + 1 };
}
