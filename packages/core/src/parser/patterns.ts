/**
 * FLARE parser constants and configuration.
 * Shared regex patterns, default values, and validation rules.
 *
 * Inside the backticks of a prompt, `\`` is a literal backtick, `\\` a literal
 * backslash and `\{` a literal brace. Any other backslash is kept as written.
 */

/** FLARE command syntax patterns */
export const patterns = {
  /** Exactly one command: { flare model:name temp:0.8 sum `prompt` } */
  flareCommand: /^\s*\{\s*flare\s+([^`{}]+?)\s*`((?:\\[\s\S]|[^\\`])+)`\s*\}\s*$/,

  /** Every well-formed command in a text */
  flareGlobal: /\{\s*flare\s+[^`{}]+?\s*`(?:\\[\s\S]|[^\\`])+`\s*\}/g,

  /** The opening of a command */
  flareStart: /\{\s*flare\s/,

  /** Parameter splitting (whitespace) */
  parameterSplit: /\s+/,
} as const;

/** Default values for parsed commands */
export const defaults = {
  temperature: 1.0,
  model: [] as string[],
  postProcessing: [] as string[],
} as const;

/** Supported post-processing commands */
export const postProcessingCommands = new Set([
  'sum',    // Summarization
  'comb',   // Combination
  'vote',   // Voting
  'diff',   // Difference analysis
  'exp',    // Expansion
  'filter', // Filtering
]);

/** Parameter validation rules */
export const validation = {
  temperature: { min: 0.0, max: 2.0 },
} as const;
