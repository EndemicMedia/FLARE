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
import {
  createRunHealth,
  recoveryDeadline,
  sumUsage,
  type Attempt,
  type Delta,
  type RecoveryNotice,
} from '../models/recover.js';
import type { RetryNotice } from '../relay/request.js';
import { FlareApiError } from '../relay/errors.js';
import { legacyModelIds, resolveModelId } from '../relay/models.js';
import { applyPostProcessing, type OperationReport } from '../postProcessing/index.js';
import { recoveryDefaults, runDefaults } from '../config/defaults.js';
import { createLimiter } from './limiter.js';
import { estimateCalls } from './estimate.js';
import { FlareBudgetError } from './errors.js';
import { resolveReferences } from './references.js';
import { escalate, notNeeded, skippedOperations } from './escalate.js';
import { majorityOf, tally } from '../postProcessing/majority.js';
import type {
  Escalation,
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
  const parsed: FlareSpec = typeof command === 'string' ? parseFlare(command) : toFlareSpec(command);
  // An option that is present but undefined does not unset the context's.
  const set = Object.fromEntries(Object.entries(options).filter(([, value]) => value !== undefined));
  const run: FlareContext = { ...context, ...set };
  const spec = resolveReferences(parsed, run.variables);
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
  const end = recoveryDeadline(run);
  // The models stop early enough to leave the operations their time.
  const each = run.recovery?.operationReserveMs ?? recoveryDefaults.operationReserveMs;
  const reducers = estimate.operations - (spec.check === undefined ? 0 : 1);
  const reserve = Math.max(0, Math.min(each * reducers, (end - startedAt) / 2));
  const health = createRunHealth([...spec.model, ...(spec.first ?? [])].map((m) => resolveModelId(m, run.provider.defaultModel)));
  run.recoveryRun = { until: end, allowance, health, limiter };
  let operationCalls = 0;
  const policy = run.recovery;
  // `exact`: no model the command does not name is ever asked.
  const named = [
    ...new Set([...spec.model, ...(spec.first ?? []), ...(spec.check ?? []), ...spec.operations.flatMap((o) => o.model ?? [])]),
  ];
  const modelRun: FlareContext = {
    ...run,
    recoveryRun: { ...run.recoveryRun, until: end - reserve },
    ...(spec.exact ? { recovery: { ...policy, fallbackModels: [] } } : {}),
  };
  if (spec.exact) run.recovery = { ...policy, fallbackModels: named };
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

  // Candidate text is passed on only when somebody listens.
  const delta = run.onEvent
    ? (kind: TraceEntry['kind'], index: number, model: string) => (piece: Delta) =>
        emit({ type: 'delta', kind, index, model, ...piece })
    : undefined;

  emit({ type: 'run-start', estimate });
  try {
    const temperature = spec.temp ?? defaults.temperature;
    const asking = {
      system: spec.system,
      maxTokens: spec.maxTokens,
      limiter,
      cache: run.cache,
    };
    /** Events and trace entries of one list of models. */
    const watch = (kind: 'model' | 'first', models: string[]) => {
      const entries: TraceEntry[] = [];
      return {
        onStart: (index: number) => {
          entries[index] = begin(kind, index, models[index]);
          if (kind === 'model') emit({ type: 'model-start', index, model: models[index] });
        },
        onRetry: (index: number, retry: RetryNotice) =>
          emit({ type: 'retry', kind, index, model: models[index], ...retry }),
        onRecovery: (index: number, notice: RecoveryNotice) =>
          emit({ type: 'recovery', kind, index, model: models[index], ...notice }),
        ...(delta ? { onDelta: (index: number, piece: Delta) => delta(kind, index, models[index])(piece) } : {}),
        onEnd: (index: number, response: ModelQueryResult) => {
          const { success: ok, answeredBy, usage, errorCode } = response;
          const outcome = {
            ok,
            ...(answeredBy ? { answeredBy } : {}),
            ...(usage ? { usage } : {}),
            ...(errorCode ? { errorCode } : {}),
          };
          // A model dropped while it waited for its turn was never called.
          if (entries[index]) finish(entries[index], outcome, response.recovery);
          if (kind === 'model') emit({ type: 'model-end', index, model: models[index], response });
        },
      };
    };

    const escalation = spec.first
      ? await escalate(spec, run, modelRun, {
          asking: { ...asking, ...watch('first', spec.first), cacheScope: 'first' },
          temperature,
          // The first stage leaves the listed models at least half of their time.
          until: startedAt + (end - reserve - startedAt) / 2,
          limiter,
          begin,
          finish,
          delta,
        })
      : undefined;
    if (escalation) emit({ type: 'escalation', escalation });
    const skipped = escalation && !escalation.escalated;

    // A majority is reached the moment enough answers are equal.
    const counting = spec.operations[0]?.name === 'majority' && spec.model.length > 1 && run.stragglers !== false;
    const needed = majorityOf(spec.model.length);
    const modelResponses = skipped
      ? notNeeded(spec.model, emit)
      : await queryMultipleModels(spec.model, spec.prompt, temperature, modelRun, {
          ...asking,
          ...watch('model', spec.model),
          stragglers: stragglerRule(spec, run),
          ...(counting
            ? {
                decided: (answers: ModelQueryResult[]) =>
                  tally(answers.map((a) => ({ ...a, text: a.response! }))).count >= needed
                    ? `Not needed: ${needed} of ${spec.model.length} models had already given the same answer`
                    : undefined,
              }
            : {}),
        });

    if (!skipped && !modelResponses.some((r) => r.success)) {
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
    const result = skipped
      ? (skippedOperations(spec.operations, operations, emit), escalation!.responses[0].response!)
      : await applyPostProcessing(
      modelResponses,
      spec.operations,
      { model: spec.model, command: spec.prompt, system: spec.system, maxTokens: spec.maxTokens, strict: spec.strict },
      run,
      operations,
      {
        async call(operation, index, request) {
          const model = request.modelName!;
          return limiter.run(async () => {
            // Leave the later operations their share of the reserve.
            const later = Math.max(0, estimate.operations - ++operationCalls);
            run.recoveryRun!.until = end - (estimate.operations ? (reserve * later) / estimate.operations : 0);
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
                  ...(delta ? { onDelta: delta('operation', index, model) } : {}),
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

    const diagnostics = [...diagnoseEscalation(spec, escalation), ...diagnose(spec, modelResponses, operations)];
    const execution: FlareExecutionResult = {
      result,
      ...(escalation ? { escalation } : {}),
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

/**
 * Stragglers are dropped only for an operation that reduces the answers to one
 * and does not compare them all: not for `diff`, `comb` or a plain list.
 */
function stragglerRule(spec: FlareSpec, run: FlareContext): { quorum: number; graceMs?: number } | undefined {
  if (run.stragglers === false) return undefined;
  const first = spec.operations.find((o) => o.name !== 'filter')?.name;
  if (first !== 'vote' && first !== 'sum' && first !== 'exp') return undefined;
  const models = spec.model.length;
  const quorum = run.stragglers?.quorum ?? Math.floor(models / 2) + 1;
  return quorum >= 1 && quorum < models ? { quorum, graceMs: run.stragglers?.graceMs } : undefined;
}

function diagnoseEscalation(spec: FlareSpec, escalation?: Escalation): FlareDiagnostic[] {
  if (!escalation) return [];
  const why = {
    agreed: 'the two first answers agreed',
    passed: `${spec.check} accepted the first answer`,
    disagreed: 'the two first answers differed',
    rejected: `${spec.check} did not accept the first answer`,
    failed: 'a first answer or its check gave nothing usable',
  }[escalation.reason];
  const found: FlareDiagnostic[] = [
    escalation.escalated
      ? { severity: 'info', code: 'escalated', message: `The listed models were asked because ${why}` }
      : { severity: 'info', code: 'not_escalated', message: `The listed models were not asked: ${why}` },
  ];
  if (escalation.checkError) {
    const message = `check:${spec.check} could not be used, so the listed models were asked: ${escalation.checkError}`;
    found.push({ severity: 'warning', code: 'check_failed', message });
  }
  for (const response of escalation.responses) {
    const { model, substitute, answeredBy, recovery } = response;
    const add = (code: FlareDiagnostic['code'], message: string) => found.push({ severity: 'warning', code, message });
    if (!response.success) add('model_failed', `First model ${model} failed: ${response.error}`);
    else if (substitute) add('model_substituted', substituted(`First model ${model}`, model, substitute, answeredBy, recovery));
    if (response.finishReason === 'length') add('answer_truncated', `The answer of ${model} was cut off at the token limit`);
  }
  return found;
}

function recovered(what: string, asked: string, answeredBy: string | undefined, attempts: Attempt[]): string {
  const why = [...new Set(attempts.flatMap((a) => (a.errorCode === 'cancelled' ? [] : (a.errorCode ?? []))))].join(', ');
  const by = answeredBy ?? asked;
  return `${what}: recovered after ${attempts.length} asks (${why}); the answer is from ${by}`;
}

/** Said when another model than the one asked for wrote the answer. */
function substituted(what: string, asked: string, substitute: string, answeredBy: string | undefined, attempts?: Attempt[]) {
  const by = answeredBy && answeredBy !== substitute ? `${substitute} (${answeredBy})` : substitute;
  const why = [...new Set((attempts ?? []).flatMap((a) => (a.errorCode && a.errorCode !== 'cancelled' ? a.errorCode : [])))];
  const because = why.length ? ` (${why.join(', ')})` : '';
  return `${what}: ${asked} gave no usable answer in time${because}; ${by} was asked instead and wrote this one`;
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
    if (response.success && response.substitute) {
      const twin = models.findIndex((r, i) => i !== modelIndex && r.success && r.answeredBy === response.answeredBy);
      const same =
        twin === -1 ? '' : `. Answer ${twin + 1} is by the same model, so the two are not independent`;
      const message =
        substituted(`Model ${model}`, model, response.substitute, response.answeredBy, response.recovery) + same;
      found.push({ severity: 'warning', code: 'model_substituted', message, modelIndex });
    } else if (response.success && response.recovery && response.finishReason !== 'length') {
      const message = recovered(`Model ${model}`, model, response.answeredBy, response.recovery);
      found.push({ severity: 'info', code: 'recovered', message, modelIndex });
    }
    if (response.errorCode === 'not_needed') {
      const message = `Model ${model}: ${response.error}`;
      found.push({ severity: 'info', code: 'model_not_needed', message, modelIndex });
    } else if (!response.success) {
      const gone = response.errorCode === 'dropped';
      const message = gone ? `Model ${model} was dropped. ${response.error}` : `Model ${model} failed: ${response.error}`;
      found.push({ severity: 'warning', code: gone ? 'model_dropped' : 'model_failed', message, modelIndex });
    } else if (response.finishReason === 'length') {
      const message = `The answer of ${model} was cut off at the token limit${again(response.recovery)}`;
      found.push({ severity: 'warning', code: 'answer_truncated', message, modelIndex });
    }
  });

  const cached = models.filter((r) => r.cached).length;
  if (cached) {
    const message = `${cached} of ${models.length} answers were taken from the cache`;
    found.push({ severity: 'info', code: 'answers_cached', message });
  }

  operations.forEach((report, operationIndex) => {
    const { operation, outcome } = report;
    const add = (severity: FlareDiagnostic['severity'], code: FlareDiagnostic['code'], message: string) =>
      found.push({ severity, code, message, operationIndex });
    if (outcome === 'fallback') {
      const who = report.model ? ` (model ${report.model})` : '';
      add('warning', 'operation_fallback', `${operation} failed${who}: ${report.error}`);
    } else if (outcome === 'skipped' && report.reason !== 'not_needed') {
      const why = report.reason === 'identical' ? 'identical answers' : 'only one answer';
      add('info', 'operation_skipped', `${operation} had ${why} and did nothing`);
    }
    if (report.substitute && outcome === 'applied') {
      const message = substituted(operation, report.model!, report.substitute, report.answeredBy, report.recovery);
      add('warning', 'model_substituted', message);
    } else if (report.recovery && outcome === 'applied' && report.finishReason !== 'length') {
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
