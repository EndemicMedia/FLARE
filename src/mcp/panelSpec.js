// START: panelSpec function
/**
 * The arguments of `flare_panel` as a FLARE spec. The prompt is data: nothing in
 * it is read as FLARE. toFlareSpec does the checking.
 */
export function panelSpec({ prompt, models, operation = 'sum', judge, system, max_tokens: maxTokens, temperature, exact }) {
  if (judge !== undefined && operation === 'none') throw new Error('judge needs an operation');
  return {
    prompt,
    model: models ?? ['auto', 'auto:fast', 'auto:large'],
    ...(system !== undefined && { system }),
    ...(maxTokens !== undefined && { maxTokens }),
    ...(temperature !== undefined && { temp: temperature }),
    ...(exact !== undefined && { exact }),
    operations: operation === 'none' ? [] : [{ name: operation, ...(judge !== undefined && { model: judge }) }]
  };
}
// END: panelSpec function
