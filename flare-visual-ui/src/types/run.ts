/** What a run reported, in the shape the editor shows. Never saved or shared. */
import type { PostProcessingCommand } from '@flare/core';

export interface ModelRun {
  /** The model asked. */
  model: string;
  ok: boolean;
  answeredBy?: string;
  text?: string;
  error?: string;
  tokens?: number;
  durationMs?: number;
  truncated?: boolean;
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
  /** For `filter`: answers removed (1-based) and why. */
  dropped?: { answer: number; reason: 'short' | 'duplicate' }[];
  error?: string;
  tokens?: number;
  durationMs?: number;
  truncated?: boolean;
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
}
