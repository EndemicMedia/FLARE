/**
 * `first:`: ask one or two models before the listed ones, and ask those only
 * when the two answers differ or `check:` does not accept the one.
 */
import type { FlareContext } from '../config/context.js';
import type { FlareSpec, OperationSpec } from '../types/index.js';
import { postProcessingConfig } from '../config/defaults.js';
import { queryMultipleModels, type ModelQueryResult, type QueryMultipleOptions } from '../models/queryMultiple.js';
import { queryModel } from '../models/executeQuery.js';
import type { Attempt, Delta } from '../models/recover.js';
import { FlareApiError } from '../relay/errors.js';
import { abortReason } from '../relay/request.js';
import { normalizeAnswer } from '../postProcessing/majority.js';
import type { OperationReport } from '../postProcessing/index.js';
import type { Limiter } from './limiter.js';
import type { Escalation, FlareEvent, TraceEntry } from './types.js';

interface Stage {
  asking: QueryMultipleOptions;
  temperature: number;
  /** When the first stage has to be over. */
  until: number;
  limiter: Limiter;
  begin(kind: TraceEntry['kind'], index: number, model: string): TraceEntry;
  finish(entry: TraceEntry, outcome: Partial<TraceEntry>, attempts?: Attempt[]): void;
  delta?: (kind: TraceEntry['kind'], index: number, model: string) => (piece: Delta) => void;
}

/** YES, NO, or null for a reply that is neither. */
export function readVerdict(reply: string): boolean | null {
  const text = reply.replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/[*_`"']+/g, '');
  const word = /^\W*(yes|no)\b/i.exec(text)?.[1].toLowerCase();
  return word ? word === 'yes' : null;
}

export async function escalate(spec: FlareSpec, run: FlareContext, models: FlareContext, stage: Stage): Promise<Escalation> {
  const context = { ...models, recoveryRun: { ...models.recoveryRun!, until: stage.until } };
  const responses = await queryMultipleModels(spec.first!, spec.prompt, stage.temperature, context, stage.asking);
  const done = (escalated: boolean, reason: Escalation['reason'], checkError?: string): Escalation => ({
    escalated,
    reason,
    responses,
    ...(checkError ? { checkError } : {}),
  });
  if (!responses.every((r) => r.success && r.finishReason !== 'length')) return done(true, 'failed');

  if (spec.check === undefined) {
    const [a, b] = responses;
    // A stand-in that wrote both answers is one opinion, not two.
    const alone = (a.substitute || b.substitute) && a.answeredBy === b.answeredBy;
    const first = normalizeAnswer(a.response!);
    // Two answers of which nothing is left (`...`, `***`) agree on nothing.
    const agreed = !alone && first !== '' && first === normalizeAnswer(b.response!);
    return agreed ? done(false, 'agreed') : done(true, 'disagreed');
  }

  const model = spec.check;
  const prompt =
    postProcessingConfig.check.prompt +
    `Question:\n${spec.prompt}\n\n` +
    (spec.system ? `The answer had to follow these instructions:\n${spec.system}\n\n` : '') +
    `Answer:\n${responses[0].response}`;
  return stage.limiter.run(async () => {
    const entry = stage.begin('check', 0, model);
    try {
      const reply = await queryModel(
        {
          modelName: model,
          prompt,
          temp: postProcessingConfig.check.temperature,
          accept: (text) => readVerdict(text) !== null,
          ...(stage.delta ? { onDelta: stage.delta('check', 0, model) } : {}),
        },
        context
      );
      const usage = reply.usage ? { usage: reply.usage } : {};
      stage.finish(entry, { ok: true, answeredBy: reply.model, ...usage }, reply.recovery);
      const verdict = readVerdict(reply.content);
      // Another model's verdict does not stand in for the one the command names.
      if (reply.substitute) {
        return done(true, 'failed', `it gave no usable answer, and the verdict of ${reply.substitute} does not count`);
      }
      if (verdict === null) return done(true, 'failed', 'it replied with neither YES nor NO');
      return verdict ? done(false, 'passed') : done(true, 'rejected');
    } catch (error) {
      if (run.signal?.aborted) throw abortReason(run.signal);
      if (!(error instanceof FlareApiError)) throw error;
      stage.finish(entry, { errorCode: error.code }, error.recovery);
      return done(true, 'failed', error.message);
    }
  }, run.signal);
}

/** The listed models of a run whose first answer was enough. */
export function notNeeded(models: string[], emit: (event: FlareEvent) => void): ModelQueryResult[] {
  return models.map((model, index) => {
    const error = 'Not asked: the first answer was enough';
    const response: ModelQueryResult = { model, success: false, errorCode: 'not_needed', error };
    emit({ type: 'model-end', index, model, response });
    return response;
  });
}

export function skippedOperations(
  steps: OperationSpec[],
  reports: OperationReport[],
  emit: (event: FlareEvent) => void
): void {
  steps.forEach(({ name }, index) => {
    const report: OperationReport = { operation: name, outcome: 'skipped', reason: 'not_needed' };
    reports.push(report);
    emit({ type: 'operation-end', index, operation: name, report });
  });
}
