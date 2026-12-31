/**
 * Main FLARE execution orchestrator.
 * parse → check the budget → query models → post-process → return result.
 */
import type { FlareContext } from '../config/context.js';
import type { FlareSpec, FlareSpecInput } from '../types/index.js';
import { parseFlare } from '../parser/parseFlare.js';
import { toFlareSpec } from '../parser/spec.js';
import { defaults } from '../parser/patterns.js';
import { queryMultipleModels, type ModelQueryResult } from '../models/queryMultiple.js';
import { queryModel } from '../models/executeQuery.js';
import { recoveryDeadline, sumUsage, type Attempt } from '../models/recover.js';
import { FlareApiError } from '../relay/errors.js';
import { legacyModelIds, resolveModelId } from '../relay/models.js';
import { applyPostProcessing, type OperationReport } from '../postProcessing/index.js';
import { runDefaults } from '../config/defaults.js';
import { createLimiter } from './limiter.js';
import { estimateCalls } from './estimate.js';
import { FlareBudgetError } from './errors.js';
import type {
  FlareDiagnostic,
  FlareEvent,
  FlareExecutionResult,
  RunOptions,
  RunUsage,
  TraceEntry,
} from './types.js';

export type { FlareExecutionResult } from './types.js';

/**
 * Execute a FLARE command string, or a spec already parsed, end-to-end.
 * `options` override the same settings of the context.
 *
 * Rejects with FlareParseError or FlareBudgetError before any request, with
 * FlareApiError when every model fails or `strict` refuses a fallback, and with
 * the abort reason when the signal aborts.
 *
 * ```ts
 * const ctx = createContext({ apiKey: process.env.RELAY_API_KEY });
 * const { result } = await executeFlareCommand('{ flare model:auto,auto vote `Explain AI` }', ctx);
 * ```
 */
export async function executeFlareCommand(
  command: string | FlareSpecInput,
  context: FlareContext,
  options: RunOptions = {}
): Promise<FlareExecutionResult> {
  const spec: FlareSpec = typeof command === 'string' ? parseFlare(command) : toFlareSpec(command);
  // An option that is present but undefined does not unset the context's.
  const set = Object.fromEntries(Object.entries(options).filter(([, value]) => value !== undefined));
  const run: FlareContext = { ...context, ...set };
  const maxCalls = run.maxCalls ?? runDefaults.maxCalls;
  const estimate = estimateCalls(spec);
  // Written so that a limit which is not a number refuses rather than allows.
  if (!(estimate.total <= maxCalls)) throw new FlareBudgetError(estimate.total, maxCalls);
  const limiter = run.limiter ?? createLimiter(run.concurrency ?? runDefaults.concurrency);

  const emit = (event: FlareEvent) => {
    try {
      run.onEvent?.(event);
    } catch {
      // A listener must not break the run.
    }
  };

  const startedAt = Date.now();
  // Recovery may use what the estimate leaves of the call limit, within one stretch of time.
  let left = maxCalls - estimate.total;
  const allowance = { take: () => left >= 1 && (run.callAllowance?.take() ?? true) && (left--, true) };
  run.recoveryRun = undefined;
  run.recoveryRun = { until: recoveryDeadline(run), allowance };
  const started = new Set<number>();
  const trace: TraceEntry[] = [];
  const begin = (kind: TraceEntry['kind'], index: number, model: string) => {
    const entry: TraceEntry = { kind, index, model, ok: false, startMs: Date.now() - startedAt, durationMs: 0 };
    trace.push(entry);
    return entry;
  };
  const finish = (entry: TraceEntry, outcome: Partial<TraceEntry>, attempts?: Attempt[]) => {
    // What a call that recovered or gave up used is the sum of its asks.
    const spent = attempts && { attempts, usage: sumUsage(attempts.map((a) => a.usage)) };
    Object.assign(entry, outcome, spent, { durationMs: Date.now() - startedAt - entry.startMs });
  };

  emit({ type: 'run-start', estimate });
  try {
    const temperature = spec.temp ?? defaults.temperature;
    const modelTrace: TraceEntry[] = [];
    const modelResponses = await queryMultipleModels(spec.model, spec.prompt, temperature, run, {
      system: spec.system,
      maxTokens: spec.maxTokens,
      limiter,
      onStart: (index) => {
        modelTrace[index] = begin('model', index, spec.model[index]);
        emit({ type: 'model-start', index, model: spec.model[index] });
      },
      onRetry: (index, retry) => emit({ type: 'retry', kind: 'model', index, model: spec.model[index], ...retry }),
      onRecovery: (index, notice) =>
        emit({ type: 'recovery', kind: 'model', index, model: spec.model[index], ...notice }),
      onEnd: (index, response) => {
        const { success: ok, answeredBy, usage, errorCode } = response;
        const outcome = {
          ok,
          ...(answeredBy ? { answeredBy } : {}),
          ...(usage ? { usage } : {}),
          ...(errorCode ? { errorCode } : {}),
        };
        finish(modelTrace[index], outcome, response.recovery);
        emit({ type: 'model-end', index, model: spec.model[index], response });
      },
    });

    if (!modelResponses.some((r) => r.success)) {
      const errors = modelResponses.map((r) => `${r.model}: ${r.error}`).join('; ');
      // Carry the first failure's code so callers can branch on it.
      const [first] = modelResponses;
      throw new FlareApiError({
        message: `All models failed. Errors: ${errors}`,
        code: first.errorCode ?? 'all_models_failed',
        status: first.status,
        model: first.model,
        retryAfterMs: first.retryAfterMs,
      });
    }

    const operations: OperationReport[] = [];
    const result = await applyPostProcessing(
      modelResponses,
      spec.operations,
      { model: spec.model, command: spec.prompt, system: spec.system, maxTokens: spec.maxTokens, strict: spec.strict },
      run,
      operations,
      {
        async call(operation, index, request) {
          const model = request.modelName!;
          return limiter.run(async () => {
            const entry = begin('operation', index, model);
            entry.operation = operation;
            // Once per step, also when several judges are asked.
            if (!started.has(index)) {
              started.add(index);
              emit({ type: 'operation-start', index, operation, model });
            }
            try {
              const answer = await queryModel(
                {
                  ...request,
                  onRetry: (retry) => emit({ type: 'retry', kind: 'operation', index, model, ...retry }),
                  onRecovery: (notice) => emit({ type: 'recovery', kind: 'operation', index, model, ...notice }),
                },
                run
              );
              const outcome = { ok: true, answeredBy: answer.model, ...(answer.usage ? { usage: answer.usage } : {}) };
              finish(entry, outcome, answer.recovery);
              return answer;
            } catch (error) {
              const known = error instanceof FlareApiError;
              finish(entry, known ? { errorCode: error.code } : {}, known ? error.recovery : undefined);
              throw error;
            }
          }, run.signal);
        },
        done: (index, report) => emit({ type: 'operation-end', index, operation: report.operation, report }),
      }
    );

    const diagnostics = diagnose(spec, modelResponses, operations);
    const execution: FlareExecutionResult = {
      result,
      modelResponses,
      operations,
      status: diagnostics.some((d) => d.severity === 'warning') ? 'degraded' : 'ok',
      diagnostics,
      trace,
      usage: totalUsage(trace),
    };
    emit({ type: 'run-end', result: execution });
    return execution;
  } catch (error) {
    emit({ type: 'run-error', error });
    throw error;
  }
}

function totalUsage(trace: TraceEntry[]): RunUsage {
  const calls = trace.reduce((sum, entry) => sum + (entry.attempts?.length ?? 1), 0);
  const total: RunUsage = { calls, tokens: 0, promptTokens: 0, completionTokens: 0 };
  for (const { usage } of trace) {
    const prompt = usage?.prompt_tokens ?? 0;
    const completion = usage?.completion_tokens ?? 0;
    total.promptTokens += prompt;
    total.completionTokens += completion;
    total.tokens += usage?.total_tokens ?? prompt + completion;
  }
  return total;
}

function recovered(what: string, asked: string, answeredBy: string | undefined, attempts: Attempt[]): string {
  const why = [...new Set(attempts.flatMap((a) => a.errorCode ?? []))].join(', ');
  const by = answeredBy ?? asked;
  return `${what}: recovered after ${attempts.length} asks (${why}); the answer is from ${by}`;
}

/** Said when the answer was written with more room than the command allowed. */
function raised(asked: number | undefined, attempts: Attempt[]): string {
  const used = [...attempts].reverse().find((a) => a.ok)?.maxTokens;
  if (asked === undefined || used === undefined || used <= asked) return '';
  return `; max_tokens was raised from ${asked} to ${used}, so it may be longer than max:${asked}`;
}

const again = (attempts?: Attempt[]) => (attempts ? `, also after ${attempts.length} asks` : '');

function diagnose(spec: FlareSpec, models: ModelQueryResult[], operations: OperationReport[]): FlareDiagnostic[] {
  const found: FlareDiagnostic[] = [];

  models.forEach((response, modelIndex) => {
    const { model } = response;
    if (Object.prototype.hasOwnProperty.call(legacyModelIds, model)) {
      const message = `Model ${model} no longer exists and was sent as ${resolveModelId(model)}`;
      found.push({ severity: 'info', code: 'legacy_model_id', message, modelIndex });
    }
    if (response.success && response.recovery && response.finishReason !== 'length') {
      const message =
        recovered(`Model ${model}`, model, response.answeredBy, response.recovery) +
        raised(spec.maxTokens, response.recovery);
      found.push({ severity: 'info', code: 'recovered', message, modelIndex });
    }
    if (!response.success) {
      const message = `Model ${model} failed: ${response.error}`;
      found.push({ severity: 'warning', code: 'model_failed', message, modelIndex });
    } else if (response.finishReason === 'length') {
      const message = `The answer of ${model} was cut off at the token limit${again(response.recovery)}`;
      found.push({ severity: 'warning', code: 'answer_truncated', message, modelIndex });
    }
  });

  operations.forEach((report, operationIndex) => {
    const { operation, outcome } = report;
    const add = (severity: FlareDiagnostic['severity'], code: FlareDiagnostic['code'], message: string) =>
      found.push({ severity, code, message, operationIndex });
    if (outcome === 'fallback') {
      add('warning', 'operation_fallback', `${operation} failed (model ${report.model}): ${report.error}`);
    } else if (outcome === 'skipped') {
      add('info', 'operation_skipped', `${operation} had only one answer and did nothing`);
    }
    if (report.recovery && outcome === 'applied' && report.finishReason !== 'length') {
      add('info', 'recovered', recovered(operation, report.model!, report.answeredBy, report.recovery));
    }
    if (report.model && Object.prototype.hasOwnProperty.call(legacyModelIds, report.model)) {
      const sent = resolveModelId(report.model);
      add('info', 'legacy_model_id', `Model ${report.model} of ${operation} no longer exists and was sent as ${sent}`);
    }
    if (report.finishReason === 'length') {
      add('warning', 'answer_truncated', `The answer of ${operation} was cut off at the token limit${again(report.recovery)}`);
    }
    if (report.dropped?.length) {
      const list = report.dropped.map((d) => `${d.candidate + 1} (${d.reason})`).join(', ');
      add('info', 'answers_filtered', `filter removed answer ${list}`);
    }
  });

  // Unreduced answers are joined under a header, which is easy to miss.
  const reduced = spec.operations.some((o) => o.name !== 'filter');
  const dropped = operations.reduce((sum, o) => sum + (o.dropped?.length ?? 0), 0);
  if (!reduced && models.filter((r) => r.success).length - dropped > 1) {
    const message = 'No operation reduced the answers, so they were combined';
    found.push({ severity: 'info', code: 'answers_combined', message });
  }
  return found;
}
