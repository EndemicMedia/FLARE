/**
 * Counting equal short answers, without a judge.
 */
const WRAPPING = /^[\s*_`"'“”‘’]+|[\s*_`"'“”‘’.!?,;:]+$/g;

/** What two answers must share to count as the same: case, quotes, emphasis and end punctuation aside. */
export function normalizeAnswer(text: string): string {
  return text
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(WRAPPING, '')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

/** An answer and who wrote it. */
export interface Voice {
  text: string;
  answeredBy?: string;
  /** Set when another model was asked in place of the listed one. */
  substitute?: string;
}

/** How many opinions equal answers are: what one stand-in wrote counts once per writer. */
function opinions(voices: Voice[]): number {
  const writer = (v: Voice) => v.answeredBy ?? v.substitute!;
  const own = voices.filter((v) => !v.substitute);
  const known = new Set(own.map((v) => v.answeredBy));
  const stoodIn = new Set(voices.filter((v) => v.substitute).map(writer).filter((w) => !known.has(w)));
  return own.length + stoodIn.size;
}

/**
 * The first of the most frequent answers, preferably as a model gave it itself,
 * and how often it was given. An answer of which nothing is left once
 * normalised (`...`, `***`) is nobody's vote.
 */
export function tally(answers: Array<string | Voice>): { index: number; count: number } {
  const voices = answers.map((a): Voice => (typeof a === 'string' ? { text: a } : a));
  const keys = voices.map((v) => normalizeAnswer(v.text));
  let best = { index: 0, count: 0 };
  keys.forEach((key, index) => {
    if (!key) return;
    const equal = voices.filter((_, i) => keys[i] === key);
    const count = opinions(equal);
    const own = voices.findIndex((v, i) => keys[i] === key && !v.substitute);
    if (count > best.count) best = { index: own < 0 ? index : own, count };
  });
  return best;
}

/** More than half of the models asked. */
export const majorityOf = (models: number) => Math.floor(models / 2) + 1;
