/**
 * FLARE parser types
 */

export type PostProcessingCommand = 'sum' | 'comb' | 'vote' | 'diff' | 'exp' | 'filter';

/** One post-processing step, in written order. */
export interface OperationSpec {
  name: PostProcessingCommand;
  /** Model for this step only; `comb` and `filter` call none. */
  model?: string;
}

/** A command as data: what `parseFlare` reads and `printFlare` writes. */
export interface FlareSpec {
  /** `['auto']` when `model:` is not written. */
  model: string[];
  /** Absent when not written; the engine then sends 1. */
  temp?: number;
  /** `max:`, sent as `max_tokens`. */
  maxTokens?: number;
  system?: string;
  strict: boolean;
  operations: OperationSpec[];
  prompt: string;
}

/** What `printFlare` and the engine accept: only the prompt is required. */
export type FlareSpecInput = Partial<FlareSpec> & { prompt: string };

/** Offsets into the source string (UTF-16), end exclusive. */
export interface Span {
  start: number;
  end: number;
}

export interface FlareParamNode extends Span {
  /** `model`, `temp`, `temperature`, `max`, `system`, `strict` or an operation. */
  key: string;
  /** As written (unescaped for `system`); absent for a bare keyword. */
  value?: string;
  /** Where the value is, backticks included for `system`. */
  valueSpan?: Span;
}

export interface FlareAst extends FlareSpec, Span {
  type: 'command';
  /** The text between the prompt's backticks. */
  promptSpan: Span;
  params: FlareParamNode[];
}

/** The flat shape returned by `parseFlareCommand`. */
export interface ParsedFlareCommand {
  model: string[];
  temp: number;
  postProcessing: PostProcessingCommand[];
  command: string;
  /** Only when written. */
  maxTokens?: number;
  system?: string;
  strict?: boolean;
  /** Only when one operation is written with two different models, which `*_model` cannot express. */
  operations?: OperationSpec[];
  /** Original command text (set by extractAndParse) */
  _originalText?: string;
  /** Index in source text (set by extractAndParse) */
  _index?: number;
  /** Per-operation model override, e.g. sum_model, vote_model */
  [key: `${string}_model`]: string | undefined;
}
