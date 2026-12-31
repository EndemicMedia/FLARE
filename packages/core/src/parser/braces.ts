/** Offset of each `{` mapped to the `}` that closes it, found in one pass. */
export function matchingBraces(text: string): Map<number, number> {
  const open: number[] = [];
  const pairs = new Map<number, number>();
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '{') open.push(i);
    else if (text[i] === '}' && open.length > 0) pairs.set(open.pop()!, i);
  }
  return pairs;
}
