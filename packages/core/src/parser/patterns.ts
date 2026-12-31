/**
 * FLARE parser constants and configuration.
 * Shared regex patterns, default values, and validation rules.
 *
 * The grammar itself is in `scanner.ts` and docs/LANGUAGE.md. Inside backticks,
 * `\`` is a literal backtick, `\\` a literal backslash and `\{` a literal brace.
 * Any other backslash is kept as written.
 */

/** FLARE command syntax patterns */
export const patterns = {
  /** The opening of a command */
  flareStart: /\{\s*flare\s/,

  /** Parameter splitting (whitespace) */
  parameterSplit: /\s+/,

  /** `{$name}`, a reference to the result of the command with `let:name` */
  reference: /\{\$([A-Za-z_][A-Za-z0-9_-]*)\}/,

  /** A name as `let:` takes it */
  name: /^[A-Za-z_][A-Za-z0-9_-]*$/,

  /** A model id as it can be written in a command */
  modelId: /^[^\s,`{}]+$/,
} as const;

/** Values used when a parameter is not written */
export const defaults = {
  temperature: 1.0,
  model: ['auto'] as readonly string[],
  postProcessing: [] as readonly string[],
} as const;

/** Supported post-processing commands */
export const postProcessingCommands = new Set([
  'sum',    // Summarization
  'comb',   // Combination
  'vote',   // Voting
  'diff',   // Difference analysis
  'exp',    // Expansion
  'filter', // Filtering
  'majority', // Counting equal short answers
]);

/** Operations that call a model, and so may name one */
export const modelOperations = new Set(['sum', 'vote', 'diff', 'exp']);

/** Parameter validation rules */
export const validation = {
  temperature: { min: 0.0, max: 2.0 },
} as const;
