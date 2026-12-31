/** What a run reported, in the shape the editor shows. Never saved or shared. */
import type { PostProcessingCommand } from '@flare/core';

export interface ModelRun {
  /** The model asked. */
  model: string;
  ok: boolean;
  answeredBy?: string;
  text?: string;
  /** What a model that was not waited for had written so far. */
  partial?: string;
  error?: string;
  tokens?: number;
  durationMs?: number;
  truncated?: boolean;
  /** Not waited for: the run went on without this answer. */
  dropped?: boolean;
  /** Another model was asked in place of `model`. */
  substituted?: boolean;
  /** Set when recovery had to ask more than once. */
  asks?: number;
  /** Left out because the user went on with the answers so far: not a failure. */
  skipped?: boolean;
  /** Not asked, or not waited for, because the outcome was already decided. */
  notNeeded?: boolean;
  /** Taken from an earlier run: no call was made. */
  cached?: boolean;
  /** `vote` returned this answer. */
  winner?: boolean;
}

export interface StepRun {
  operation: PostProcessingCommand;
  outcome: 'applied' | 'fallback' | 'skipped';
  model?: string;
  answeredBy?: string;
  /** For `vote`: which answer is the result (1-based), and the model that wrote it. */
  chosen?: number;
  chosenModel?: string;
  /** `vote` was skipped because all answers were the same. */
  identical?: boolean;
  /** Skipped because the first answer was enough. */
  notNeeded?: boolean;
  /** Another model was asked in place of `model`. */
  substituted?: boolean;
  /** For `filter`: answers removed (1-based) and why. */
  dropped?: { answer: number; reason: 'short' | 'duplicate' }[];
  /** For `majority`: how often the answer taken was given. */
  votes?: { count: number; of: number };
  error?: string;
  tokens?: number;
  durationMs?: number;
  truncated?: boolean;
  /** Set when recovery had to ask more than once. */
  asks?: number;
  /** A failure stopped the run, as `strict` asks. */
  strict?: boolean;
}

export interface RunNote {
  severity: 'info' | 'warning';
  message: string;
}

export interface RunDetails {
  status: 'ok' | 'degraded';
  /** Model calls made. */
  calls: number;
  tokens: number;
  promptTokens: number;
  completionTokens: number;
  durationMs: number;
  models: ModelRun[];
  /** The answers of `first:`, asked before the listed models. */
  first?: ModelRun[];
  steps: StepRun[];
  notes: RunNote[];
}

/** A call that the relay refused for now, and when it is sent again. */
export interface RunWait {
  /** Which call of which command. */
  key: string;
  model: string;
  until: number;
  /** HTTP status of the refusal; 0 when there was no response. */
  status: number;
  /** The answer was not usable and this model is being asked now. */
  next?: string;
}
