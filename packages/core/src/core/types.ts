/**
 * What a run takes and reports.
 */
import type { ModelQueryResult } from '../models/queryMultiple.js';
import type { OperationReport } from '../postProcessing/index.js';
import type { PostProcessingCommand } from '../types/index.js';
import type { Usage } from '../relay/chat.js';
import type { RetryNotice } from '../relay/request.js';
import type { CallEstimate } from './estimate.js';
import type { Limiter } from './limiter.js';
import type { Attempt, CallAllowance, RecoveryNotice, RecoveryPolicy } from '../models/recover.js';

export interface RunOptions {
  /** Aborts all model calls of the run. */
  signal?: AbortSignal;
  /** Most model calls one command may make. Default 20. */
  maxCalls?: number;
  /** Most model calls in flight. Default 4. Ignored when `limiter` is given. */
  concurrency?: number;
  /** Share one limiter between runs to cap them together. */
  limiter?: Limiter;
  /** How an unusable answer is recovered from; see `recoveryDefaults`. */
  recovery?: RecoveryPolicy;
  /** Extra calls recovery may make, shared between runs; `maxCalls` applies as well. */
  callAllowance?: CallAllowance;
  /** Progress. Exceptions from it are ignored. */
  onEvent?: (event: FlareEvent) => void;
}

export type FlareDiagnosticCode =
  | 'model_failed'
  | 'answer_truncated'
  | 'recovered'
  | 'operation_fallback'
  | 'operation_skipped'
  | 'answers_filtered'
  | 'answers_combined'
  | 'legacy_model_id';

export interface FlareDiagnostic {
  /** Any `warning` makes the run `degraded`. */
  severity: 'info' | 'warning';
  code: FlareDiagnosticCode;
  message: string;
  /** Position in `modelResponses`, for model diagnostics. */
  modelIndex?: number;
  /** Position in `operations`, for operation diagnostics. */
  operationIndex?: number;
}

/** One model call, in the order the calls started. */
export interface TraceEntry {
  kind: 'model' | 'operation';
  /** Position among the models, or among the operations. */
  index: number;
  operation?: PostProcessingCommand;
  /** The model asked. */
  model: string;
  answeredBy?: string;
  ok: boolean;
  errorCode?: string;
  /** Milliseconds since the run started. */
  startMs: number;
  durationMs: number;
  usage?: Usage;
  /** Every ask of this call, when the first one was not enough; `usage` covers all. */
  attempts?: Attempt[];
}

export interface RunUsage {
  /** Model calls made, failed ones and recovery asks included; HTTP retries are not. */
  calls: number;
  /** Totals of what the relay reported; 0 where it reported nothing. */
  tokens: number;
  promptTokens: number;
  completionTokens: number;
}

export interface FlareExecutionResult {
  result: string;
  /** One entry per requested model, in command order, answered or failed. */
  modelResponses: ModelQueryResult[];
  /** One entry per post-processing operation, in the order they ran. */
  operations: OperationReport[];
  status: 'ok' | 'degraded';
  diagnostics: FlareDiagnostic[];
  trace: TraceEntry[];
  usage: RunUsage;
}

export type FlareEvent =
  | { type: 'run-start'; estimate: CallEstimate }
  | { type: 'model-start'; index: number; model: string }
  | { type: 'model-end'; index: number; model: string; response: ModelQueryResult }
  | { type: 'operation-start'; index: number; operation: PostProcessingCommand; model: string }
  | { type: 'operation-end'; index: number; operation: PostProcessingCommand; report: OperationReport }
  /** A call was refused or failed and waits `delayMs` before it is sent again. */
  | ({ type: 'retry'; kind: TraceEntry['kind']; index: number; model: string } & RetryNotice)
  /** An answer was not usable and `next` is asked. */
  | ({ type: 'recovery'; kind: TraceEntry['kind']; index: number; model: string } & RecoveryNotice)
  | { type: 'run-end'; result: FlareExecutionResult }
  /** Not sent for a command refused before the run starts (parse or budget). */
  | { type: 'run-error'; error: unknown };
