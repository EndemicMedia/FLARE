/** Turns the engine's result into what the editor shows. */
import type { FlareExecutionResult, ModelQueryResult, OperationReport, TraceEntry } from '@flare/core';
import type { ModelRun, RunDetails, StepRun } from '../types/run';
import { describeFailure } from '../engine/errorMessage';

const tokensOf = (usage?: TraceEntry['usage']) =>
  usage ? (usage.total_tokens ?? (usage.prompt_tokens ?? 0) + (usage.completion_tokens ?? 0)) : undefined;

export function toModelRun(response: ModelQueryResult, durationMs?: number): ModelRun {
  return {
    model: response.model,
    ok: response.success,
    answeredBy: response.answeredBy,
    text: response.response,
    ...(response.partial ? { partial: response.partial } : {}),
    error: response.success ? undefined : describeFailure(response),
    tokens: tokensOf(response.usage),
    durationMs,
    truncated: response.finishReason === 'length',
    ...(response.errorCode === 'dropped' || response.errorCode === 'not_needed' ? { dropped: true } : {}),
    ...(response.substitute ? { substituted: true } : {}),
    ...(response.errorCode === 'not_needed' ? { notNeeded: true } : {}),
    ...(response.cached ? { cached: true } : {}),
    ...(response.recovery ? { asks: response.recovery.length } : {}),
  };
}

export function toStepRun(report: OperationReport, durationMs?: number): StepRun {
  const { operation, outcome, model, answeredBy, choice, dropped, usage, finishReason } = report;
  const error = report.error === undefined ? undefined : describeFailure(report);
  return {
    operation,
    outcome,
    model,
    answeredBy,
    error,
    // After a failed vote the first answer is shown, which nobody chose.
    ...(report.votes ? { votes: { count: report.votes.count, of: report.votes.of } } : {}),
    ...(choice && outcome === 'applied'
      ? { chosen: choice.candidate + 1, chosenModel: choice.answeredBy ?? choice.model }
      : {}),
    ...(report.reason === 'identical' ? { identical: true } : {}),
    ...(report.reason === 'not_needed' ? { notNeeded: true } : {}),
    ...(report.substitute ? { substituted: true } : {}),
    ...(dropped ? { dropped: dropped.map((d) => ({ answer: d.candidate + 1, reason: d.reason })) } : {}),
    tokens: tokensOf(usage),
    durationMs,
    truncated: finishReason === 'length',
    ...(report.recovery ? { asks: report.recovery.length } : {}),
  };
}

export function toRunDetails(result: FlareExecutionResult, durationMs: number): RunDetails {
  const duration = (kind: TraceEntry['kind'], index: number) =>
    result.trace.find((t) => t.kind === kind && t.index === index)?.durationMs;
  const winner = result.operations.find((o) => o.outcome === 'applied' && o.choice?.modelIndex !== undefined)
    ?.choice?.modelIndex;
  return {
    status: result.status,
    ...result.usage,
    durationMs,
    ...(result.escalation ? { first: result.escalation.responses.map((r) => toModelRun(r)) } : {}),
    models: result.modelResponses.map((response, i) => ({
      ...toModelRun(response, duration('model', i)),
      ...(winner === i ? { winner: true } : {}),
    })),
    steps: result.operations.map((report, i) => toStepRun(report, duration('operation', i))),
    notes: result.diagnostics.map(({ severity, message }) => ({ severity, message })),
  };
}

export const formatDuration = (ms: number): string =>
  ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(ms < 10000 ? 1 : 0)} s`;

export const formatCalls = (calls: number): string => `${calls} ${calls === 1 ? 'call' : 'calls'}`;

/** "answered by x · 120 tokens · 1.2 s", leaving out what is not known. */
export function runMeta(run: Pick<ModelRun, 'model' | 'answeredBy' | 'tokens' | 'durationMs' | 'truncated' | 'asks' | 'cached'>): string {
  return [
    run.answeredBy && run.answeredBy !== run.model ? `answered by ${run.answeredBy}` : null,
    run.cached ? 'reused from an earlier run' : null,
    run.tokens === undefined ? null : `${run.tokens} tokens`,
    run.durationMs === undefined ? null : formatDuration(run.durationMs),
    run.truncated ? 'cut off at the token limit' : null,
    run.asks ? `asked ${run.asks} times to get an answer` : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** What the user gets when an operation fails and the run goes on. */
export const fallbackEffect = (operation: string): string =>
  operation === 'sum' || operation === 'diff'
    ? 'The answers are shown joined, unchanged.'
    : 'The first answer is shown.';

export function stepSummary(step: StepRun): string {
  if (step.outcome === 'skipped') {
    if (step.notNeeded) return 'Skipped: the first answer was enough.';
    return step.identical ? 'Skipped: the answers were identical.' : 'Skipped: there was only one answer.';
  }
  if (step.outcome === 'fallback') {
    const failed = `Failed: ${step.error}`.replace(/\.?$/, '.');
    if (step.strict) return `${failed} Strict is on, so the run stopped.`;
    return `${failed} ${fallbackEffect(step.operation)}`;
  }
  if (step.chosen !== undefined && step.votes) {
    return `${step.votes.count} of ${step.votes.of} models gave answer ${step.chosen}.`;
  }
  if (step.chosen !== undefined) {
    return `Chose answer ${step.chosen}${step.chosenModel ? ` (${step.chosenModel})` : ''}, returned unchanged.`;
  }
  if (step.dropped?.length) {
    return `Removed answer ${step.dropped.map((d) => `${d.answer} (${d.reason})`).join(', ')}.`;
  }
  return step.operation === 'filter' ? 'Removed nothing.' : 'Applied.';
}
