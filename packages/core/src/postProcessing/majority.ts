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

/** The first of the most frequent answers, and how often it was given. */
export function tally(texts: string[]): { index: number; count: number } {
  const keys = texts.map(normalizeAnswer);
  let best = { index: 0, count: 0 };
  keys.forEach((key, index) => {
    const count = keys.filter((other) => other === key).length;
    if (count > best.count) best = { index, count };
  });
  return best;
}

/** More than half of the models asked. */
export const majorityOf = (models: number) => Math.floor(models / 2) + 1;
