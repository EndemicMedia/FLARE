/**
 * Escaping for the backtick strings of the FLARE grammar.
 */

/** Make any text safe to put between the backticks of a FLARE command. */
export function escapeFlarePrompt(prompt: string): string {
  return prompt
    .replace(/\\/g, '\\\\')
    .replace(/`/g, '\\`')
    .replace(/\{(?=\s*flare\s|\$[A-Za-z_][A-Za-z0-9_-]*\})/g, '\\{');
}

/** Reverse of escapeFlarePrompt. */
export function unescapeFlarePrompt(prompt: string): string {
  return prompt.replace(/\\([\\`{])/g, '$1');
}
