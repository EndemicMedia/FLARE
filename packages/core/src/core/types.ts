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
import type { AnswerCache } from './cache.js';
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
  /**
   * When a `vote`, `sum` or `exp` goes on without the slowest models: by default
   * once most have answered, after a grace period. `false` waits for all.
   */
  stragglers?: false | { quorum?: number; graceMs?: number };
  /**
   * How many models a `majority` is counted against, when the run holds fewer
   * than were asked (the answers so far, say). Default: the models of the command.
   */
  majorityAsked?: number;
  /** Extra calls recovery may make, shared between runs; `maxCalls` applies as well. */
  callAllowance?: CallAllowance;
  /** Values of `{$name}`; model output is inserted as plain text. */
  variables?: Readonly<Record<string, string>>;
  /** Opt-in: reuse candidate answers for the same model, prompt and settings. */
  cache?: AnswerCache;
  /** Progress. Exceptions from it are ignored. */
  onEvent?: (event: FlareEvent) => void;
}

export type FlareDiagnosticCode =
  | 'model_failed'
  | 'model_not_needed'
  | 'answers_cached'
  | 'escalated'
  | 'check_failed'
  | 'not_escalated'
  | 'model_dropped'
  | 'model_substituted'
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
  /** `first` and `check` are the escalation stage. */
  kind: 'model' | 'operation' | 'first' | 'check';
  /** Position among the models of its list, or among the operations. */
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

/** What `first:` did before the listed models. */
export interface Escalation {
  /** Whether the listed models were asked. */
  escalated: boolean;
  /**
   * `agreed` and `passed` keep the first answer; `disagreed`, `rejected` (by
   * `check:`) and `failed` (a call gave nothing usable) ask the listed models.
   */
  reason: 'agreed' | 'passed' | 'disagreed' | 'rejected' | 'failed';
  /** Why the verdict of `check:` could not be used, when that is what `failed`. */
  checkError?: string;
  /** The answers of `first:`, in order. */
  responses: ModelQueryResult[];
}

export interface FlareExecutionResult {
  result: string;
  /** Only for a command with `first:`. */
  escalation?: Escalation;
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
  /**
   * A piece of text as it arrives. `stream` names one HTTP answer: recovery may
   * have several for a call, also at once; show one and drop the others. The text
   * of the result is that of `model-end` or `operation-end`, not these pieces.
   */
  | { type: 'delta'; kind: TraceEntry['kind']; index: number; model: string; asked: string; stream: string; text: string }
  | { type: 'escalation'; escalation: Escalation }
  | { type: 'operation-start'; index: number; operation: PostProcessingCommand; model: string }
  | { type: 'operation-end'; index: number; operation: PostProcessingCommand; report: OperationReport }
  /** A call was refused or failed and waits `delayMs` before it is sent again. */
  | ({ type: 'retry'; kind: TraceEntry['kind']; index: number; model: string } & RetryNotice)
  /** An answer was not usable and `next` is asked. */
  | ({ type: 'recovery'; kind: TraceEntry['kind']; index: number; model: string } & RecoveryNotice)
  | { type: 'run-end'; result: FlareExecutionResult }
  /** Not sent for a command refused before the run starts (parse or budget). */
  | { type: 'run-error'; error: unknown };
