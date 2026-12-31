// START: sumUsage function
/**
 * The calls and tokens of several runs together.
 */
export function sumUsage(usages) {
  const total = { calls: 0, tokens: 0, promptTokens: 0, completionTokens: 0 };
  for (const usage of usages) {
    for (const key of Object.keys(total)) total[key] += usage?.[key] ?? 0;
  }
  return total;
}
// END: sumUsage function
