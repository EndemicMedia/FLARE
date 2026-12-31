/**
 * Which candidate did the judge pick?
 */

/** Words that may precede the number at the start of a reply. */
const LABEL =
  /^(?:(?:the\s+)?(?:best|winning|chosen)\s+)?(?:(?:response|answer|option|candidate|choice|number|no\.)\s*)?(?:is\s*)?[:#]?\s*/i;

const squash = (text: string) => text.replace(/\s+/g, ' ').trim();

/**
 * The 0-based candidate a reply names, or null when it names none or several.
 * Accepts a number ("2", "Response 2", "**2**") or a verbatim copy of one
 * candidate.
 */
export function readChoice(reply: string, candidates: string[]): number | null {
  const text = reply.replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/[*_]+/g, '').trim();
  const index = (digits: string) => {
    const n = Number(digits);
    return n >= 1 && n <= candidates.length ? n - 1 : null;
  };

  const bare = /^\W*(\d+)\W*$/.exec(text);
  if (bare) return index(bare[1]);

  const copied = candidates.findIndex((c) => squash(c) === squash(reply));
  if (copied !== -1) return copied;

  const leading = /^(\d+)(?=\s*(?:$|[.):,;\]\n}"']|-\s))/.exec(text.replace(LABEL, ''));
  if (leading) return index(leading[1]);

  // A short sentence such as "I choose 2."
  if (text.length <= 80) {
    const numbers = [...new Set(text.match(/\d+/g) ?? [])];
    if (numbers.length === 1) return index(numbers[0]);
  }
  return null;
}
