/**
 * Post-processing operations for FLARE results.
 * All operations are isomorphic — model-calling ops require a FlareContext.
 *
 * The `parsedCommand` argument supplies the question (`command`), `system`,
 * `maxTokens`, `strict`, the models and any `*_model` override.
 */
import type { FlareContext } from '../config/context.js';
import type { OperationSpec, ParsedFlareCommand, PostProcessingCommand } from '../types/index.js';
import type { Usage } from '../relay/chat.js';
import {
  attemptsAllowed,
  endsRecovery,
  recoveryDeadline,
  sumUsage,
  type Attempt,
  type RecoveredResult,
} from '../models/recover.js';
import { FlareApiError } from '../relay/errors.js';
import { queryModel, type ModelQueryOptions } from '../models/executeQuery.js';
import { abortReason } from '../relay/request.js';
import { postProcessingConfig, recoveryDefaults } from '../config/defaults.js';
import { FlareStrictError } from '../core/errors.js';
import type { ModelQueryResult } from '../models/queryMultiple.js';
import { readChoice } from './vote.js';
import { majorityOf, normalizeAnswer, tally } from './majority.js';

export { readChoice } from './vote.js';
export { normalizeAnswer, tally, majorityOf } from './majority.js';

export type PostProcessingContext = Partial<ParsedFlareCommand>;

/** Fallbacks must not turn a cancelled run into a result. */
function throwIfAborted(context: FlareContext): void {
  if (context.signal?.aborted) throw abortReason(context.signal);
}

/** The answer `vote` returned, counted among the answers the judge saw. */
export interface VoteChoice {
  /** 0-based. */
  candidate: number;
  /** Position in the model list, when the candidate is a model's own answer. */
  modelIndex?: number;
  /** The model listed there. */
  model?: string;
  /** The model that wrote the answer. */
  answeredBy?: string;
}

/** An answer `filter` removed. */
export interface DroppedAnswer {
  /** 0-based among the answers `filter` saw. */
  candidate: number;
  reason: 'short' | 'duplicate';
  modelIndex?: number;
}

/** What happened to one post-processing operation. */
export interface OperationReport {
  operation: PostProcessingCommand;
  /**
   * `applied`: it ran. `fallback`: its model call failed (or a vote named no
   * answer) and the unprocessed answer(s) were used instead. `skipped`: there
   * was only one answer, so there was nothing to do.
   */
  outcome: 'applied' | 'fallback' | 'skipped';
  /** The model asked, for operations that call one. */
  model?: string;
  /** The model that answered. */
  answeredBy?: string;
  /** The other model asked in place of `model`. */
  substitute?: string;
  /** Why a `vote` was skipped although there were several answers; `not_needed` after `first:`. */
  reason?: 'identical' | 'not_needed';
  /** For `majority`: how many gave the answer, of how many asked, and how many were needed. */
  votes?: { count: number; of: number; needed: number };
  usage?: Usage;
  /** Set to `length` when the operation's answer was cut off. */
  finishReason?: string;
  /** For `vote`: which answer is the result, also after a fallback. */
  choice?: VoteChoice;
  /** For `filter`. */
  dropped?: DroppedAnswer[];
  /** Why it fell back. */
  error?: string;
  errorCode?: string;
  /** Every ask, when the first one was not enough (for `vote`, of every judge). */
  recovery?: Attempt[];
  /** HTTP status of the failure; 0 when there was no response. */
  status?: number;
}

/** How the engine observes and limits the calls operations make. */
export interface OperationHooks {
  call?(operation: PostProcessingCommand, index: number, request: ModelQueryOptions): Promise<RecoveredResult>;
  done?(index: number, report: OperationReport): void;
}

interface Run {
  context: FlareContext;
  command: PostProcessingContext;
  report?: OperationReport[];
  hooks?: OperationHooks;
  /** Position of this operation in the pipeline. */
  index: number;
}

function finish(run: Run, report: OperationReport): void {
  run.report?.push(report);
  run.hooks?.done?.(run.index, report);
}

/** A fallback is an error under `strict`, and a report otherwise. */
function fallBack(run: Run, report: OperationReport): void {
  finish(run, report);
  if (!run.command.strict) return;
  throw new FlareStrictError(report, {
    message: `Strict mode: ${report.operation} failed${report.model ? ` (model ${report.model})` : ''}: ${report.error}`,
    code: report.errorCode ?? 'operation_failed',
    status: report.status,
    model: report.model,
  });
}

const ask = (operation: PostProcessingCommand, request: ModelQueryOptions, run: Run): Promise<RecoveredResult> =>
  run.hooks?.call ? run.hooks.call(operation, run.index, request) : queryModel(request, run.context);

/** Make an operation's model call. Resolves to null when it failed. */
async function callOperation(
  operation: PostProcessingCommand,
  request: ModelQueryOptions,
  run: Run,
  /** Added to the fallback report. */
  extra: Partial<OperationReport> = {}
): Promise<RecoveredResult | null> {
  const model = request.modelName;
  try {
    return await ask(operation, request, run);
  } catch (error: unknown) {
    throwIfAborted(run.context);
    fallBack(run, {
      operation,
      outcome: 'fallback',
      model,
      error: error instanceof Error ? error.message : String(error),
      ...(error instanceof FlareApiError ? { errorCode: error.code, status: error.status } : {}),
      ...(error instanceof FlareApiError && error.recovery ? { recovery: error.recovery } : {}),
      ...extra,
    });
    return null;
  }
}

function applied(operation: PostProcessingCommand, model: string | undefined, answer: RecoveredResult): OperationReport {
  // What the step used is the sum of its asks.
  const usage = answer.recovery ? sumUsage(answer.recovery.map((a) => a.usage)) : answer.usage;
  return {
    operation,
    outcome: 'applied',
    model,
    answeredBy: answer.model,
    ...(answer.substitute ? { substitute: answer.substitute } : {}),
    ...(usage ? { usage } : {}),
    ...(answer.finishReason === 'length' ? { finishReason: answer.finishReason } : {}),
    ...(answer.recovery ? { recovery: answer.recovery } : {}),
  };
}

function operationModel(operation: PostProcessingCommand, run: Run): string {
  return run.command[`${operation}_model`] || run.command.model?.[0] || run.context.provider.defaultModel;
}

const questionBlock = (command: PostProcessingContext) =>
  command.command ? `Question:\n${command.command}\n\n` : '';

const numbered = (responses: string[]) =>
  responses.map((r, i) => `Response ${i + 1}:\n${r}`).join('\n\n---\n\n');

/** Ask a model to write a new text from the answers. */
async function rewrite(
  operation: 'sum' | 'diff' | 'exp',
  prompt: string,
  fallback: string,
  temp: number,
  run: Run
): Promise<string> {
  const modelName = operationModel(operation, run);
  const { system, maxTokens } = run.command;
  const answer = await callOperation(operation, { modelName, temp, prompt, system, maxTokens, leaveTime: true }, run);
  if (!answer) return fallback;
  finish(run, applied(operation, modelName, answer));
  return answer.content;
}

interface Candidate {
  text: string;
  modelIndex?: number;
  model?: string;
  answeredBy?: string;
  /** Set when another model was asked in place of the listed one. */
  substitute?: string;
  /** Left by a `vote` or `majority` that chose among several: nothing to count again. */
  reduced?: boolean;
}

async function vote(candidates: Candidate[], run: Run): Promise<Candidate> {
  if (candidates.length === 1) {
    finish(run, { operation: 'vote', outcome: 'skipped' });
    return candidates[0];
  }
  const texts = candidates.map((c) => c.text);
  const choose = (index: number): VoteChoice => {
    const { modelIndex, model, answeredBy } = candidates[index];
    return {
      candidate: index,
      ...(modelIndex === undefined ? {} : { modelIndex, model }),
      ...(answeredBy ? { answeredBy } : {}),
    };
  };
  // Nothing to choose between: no judge is paid for.
  if (texts.every((text) => text.trim() === texts[0].trim())) {
    finish(run, { operation: 'vote', outcome: 'skipped', reason: 'identical', choice: choose(0) });
    return candidates[0];
  }
  const { system } = run.command;
  const prompt =
    postProcessingConfig.voting.prompt +
    questionBlock(run.command) +
    (system ? `The answers had to follow these instructions:\n${system}\n\n` : '') +
    `Responses:\n${numbered(texts)}`;
  const modelName = operationModel('vote', run);
  // No `system` or `max`: the judge's reply is a number, not part of the result.
  const request = {
    modelName,
    leaveTime: true,
    temp: postProcessingConfig.voting.temperature,
    prompt,
    // A cut-off reply that names an answer is enough.
    accept: (reply: string) => readChoice(reply, texts) !== null,
  };
  const first = await callOperation('vote', request, run, { choice: choose(0) });
  if (!first) return candidates[0];

  const { picked, answer, stopped } = await judge(first, request, texts, run);
  const index = picked ?? 0;
  // A cut-off reply from the judge does not cut off the chosen answer.
  const report = { ...applied('vote', modelName, { ...answer, finishReason: null }), choice: choose(index) };
  if (picked === null) {
    fallBack(run, {
      ...report,
      outcome: 'fallback',
      ...(stopped
        ? {
            error: `The judge did not say which response it chose, and asking another failed: ${stopped.message}`,
            errorCode: stopped.code,
            status: stopped.status,
          }
        : { error: 'The judge did not say which response it chose', errorCode: 'vote_unreadable', status: 200 }),
    });
  } else {
    finish(run, report);
  }
  return candidates[index];
}

/**
 * Read the judge's choice; while the reply names none, ask another model. The
 * answer returned carries every ask of every judge in `recovery`.
 */
async function judge(first: RecoveredResult, request: ModelQueryOptions, texts: string[], run: Run) {
  const fallbacks = run.context.recovery?.fallbackModels ?? recoveryDefaults.fallbackModels;
  const enabled = attemptsAllowed(run.context) > 1;
  const deadline = recoveryDeadline(run.context);
  let stopped: FlareApiError | undefined;
  const bad = run.context.recoveryRun?.health.bad;
  const judges = enabled
    ? fallbacks.filter((m) => m !== request.modelName && !bad?.has(m)).slice(0, recoveryDefaults.maxJudges - 1)
    : [];
  const asks: Attempt[] = [];
  const record = (model: string, answer: RecoveredResult, picked: number | null) => {
    const own = answer.recovery ?? [{ model, answeredBy: answer.model, ok: true, usage: answer.usage }];
    const unread = picked === null ? { errorCode: 'vote_unreadable' } : {};
    const won = own.map((a) => a.ok).lastIndexOf(true);
    asks.push(...own.map((a, i) => (i === won ? { ...a, ...unread } : a)));
  };

  let answer = first;
  let picked = readChoice(answer.content, texts);
  record(request.modelName!, answer, picked);
  for (const modelName of judges) {
    if (picked !== null) break;
    throwIfAborted(run.context);
    if (Date.now() >= deadline || run.context.recoveryRun?.allowance.take() === false) break;
    try {
      const next = await ask('vote', { ...request, modelName, extra: true, leaveTime: false }, run);
      // Another judge than the one asked for.
      next.substitute ??= modelName;
      answer = next;
      picked = readChoice(next.content, texts);
      record(modelName, next, picked);
    } catch (error: unknown) {
      throwIfAborted(run.context);
      if (!(error instanceof FlareApiError)) throw error;
      asks.push(...(error.recovery ?? [{ model: modelName, ok: false, errorCode: error.code }]));
      // A refused key or a reached limit holds for every judge.
      if (endsRecovery(error)) {
        stopped = error;
        break;
      }
    }
  }
  return { picked, stopped, answer: asks.length > 1 ? { ...answer, recovery: asks } : answer };
}

/**
 * Voting: a model picks the best response, which is returned verbatim. If the
 * call fails or names no response, the first one is returned.
 */
export async function applyVoting(
  responses: string[],
  parsedCommand: PostProcessingContext,
  context: FlareContext,
  report?: OperationReport[]
): Promise<string> {
  const candidates = responses.map((text) => ({ text }));
  return (await vote(candidates, { context, command: parsedCommand, report, index: 0 })).text;
}

async function summarize(responses: string[], run: Run): Promise<string> {
  if (responses.length === 1) {
    finish(run, { operation: 'sum', outcome: 'skipped' });
    return responses[0];
  }
  const combinedText = responses.join('\n\n---\n\n');
  const prompt = postProcessingConfig.summarization.prompt + questionBlock(run.command) + combinedText;
  return rewrite('sum', prompt, combinedText, postProcessingConfig.summarization.temperature, run);
}

/** Summarization: combine and summarize responses. */
export async function applySummarization(
  responses: string[],
  parsedCommand: PostProcessingContext,
  context: FlareContext,
  report?: OperationReport[]
): Promise<string> {
  return summarize(responses, { context, command: parsedCommand, report, index: 0 });
}

/** Combination: pure string concatenation. */
export function applyCombination(responses: string[]): string {
  const { separator, header } = postProcessingConfig.combination;
  return responses.length > 1 ? `${header}\n\n${responses.join(separator)}` : responses[0];
}

async function difference(responses: string[], run: Run): Promise<string> {
  if (responses.length < 2) {
    finish(run, { operation: 'diff', outcome: 'skipped' });
    return responses[0];
  }
  const prompt =
    `Please analyze and highlight the key differences between these responses:\n\n` +
    questionBlock(run.command) +
    numbered(responses) +
    `\n\nProvide a summary that highlights what's different between these responses.`;
  return rewrite('diff', prompt, responses.join('\n\n---\n\n'), postProcessingConfig.difference.temperature, run);
}

/** Difference analysis: highlight key differences between responses. */
export async function applyDifference(
  responses: string[],
  parsedCommand: PostProcessingContext,
  context: FlareContext,
  report?: OperationReport[]
): Promise<string> {
  return difference(responses, { context, command: parsedCommand, report, index: 0 });
}

async function expand(responses: string[], run: Run): Promise<string> {
  const [base, ...others] = responses;
  const question = questionBlock(run.command);
  const prompt =
    others.length === 0
      ? `Please expand on and provide additional details for the following response:\n\n${question}${base}`
      : `Please expand on the first response using insights from the additional responses:\n\n${question}` +
        `Base Response:\n${base}\n\nAdditional Context:\n${others.join('\n\n---\n\n')}`;
  return rewrite('exp', prompt, base, postProcessingConfig.expansion.temperature, run);
}

/** Expansion: expand a response with additional detail. */
export async function applyExpansion(
  responses: string[],
  parsedCommand: PostProcessingContext,
  context: FlareContext,
  report?: OperationReport[]
): Promise<string> {
  return expand(responses, { context, command: parsedCommand, report, index: 0 });
}

/**
 * The answer most models gave, when more than half of those asked gave it.
 * No model is called. Otherwise the first of the most frequent answers stands,
 * as a fallback.
 */
function majority(candidates: Candidate[], asked: number, run: Run): Candidate {
  // One answer of one model, or what an earlier operation left: nothing to count.
  if (candidates.length === 1 && (asked === 1 || candidates[0].reduced || candidates[0].modelIndex === undefined)) {
    finish(run, { operation: 'majority', outcome: 'skipped' });
    return candidates[0];
  }
  const { index, count } = tally(candidates);
  const of = candidates[0].modelIndex === undefined ? candidates.length : asked;
  const needed = majorityOf(of);
  const { modelIndex, model, answeredBy } = candidates[index];
  const report: OperationReport = {
    operation: 'majority',
    outcome: 'applied',
    votes: { count, of, needed },
    choice: {
      candidate: index,
      ...(modelIndex === undefined ? {} : { modelIndex, model }),
      ...(answeredBy ? { answeredBy } : {}),
    },
  };
  if (count >= needed) finish(run, report);
  else {
    // Equal answers one stand-in wrote are one opinion; say so where that made the count.
    const key = normalizeAnswer(candidates[index].text);
    const equal = key ? candidates.filter((c) => normalizeAnswer(c.text) === key).length : count;
    const note = equal > count ? ' (equal answers by one stand-in model count once)' : '';
    const error = `No majority: the most frequent answer was given ${count} of ${of} times, ${needed} are needed${note}`;
    fallBack(run, { ...report, outcome: 'fallback', error, errorCode: 'no_majority', status: 200 });
  }
  return candidates[index];
}

const words = (text: string) => new Set(text.toLowerCase().split(/\s+/));

function jaccard(a: Set<string>, b: Set<string>): number {
  let shared = 0;
  for (const word of a) if (b.has(word)) shared++;
  const union = a.size + b.size - shared;
  return union === 0 ? 0 : shared / union;
}

/** Jaccard word similarity (0..1). */
export function calculateSimilarity(text1: string, text2: string): number {
  return jaccard(words(text1), words(text2));
}

/** Why each response would be removed; all null when that would remove every one. */
function filterReasons(responses: string[], keepRepeats = false): Array<DroppedAnswer['reason'] | null> {
  const sets = responses.map(words);
  const reasons = responses.map((response, i): DroppedAnswer['reason'] | null => {
    if (response.length < postProcessingConfig.filter.minLength) return 'short';
    for (let j = 0; !keepRepeats && j < i; j++) {
      if (jaccard(sets[i], sets[j]) > postProcessingConfig.filter.maxSimilarity) return 'duplicate';
    }
    return null;
  });
  return reasons.every((r) => r !== null) ? reasons.map(() => null) : reasons;
}

/**
 * Filtering: remove responses under 20 characters or repeating an earlier one.
 * It does not judge quality: a correct short answer is removed too.
 */
export function applyFiltering(responses: string[]): string[] {
  if (responses.length === 1) return responses;
  const reasons = filterReasons(responses);
  return responses.filter((_, i) => reasons[i] === null);
}

/** `keepRepeats`: a later `majority` counts them, so they are not removed here. */
function filter(candidates: Candidate[], run: Run, keepRepeats: boolean): Candidate[] {
  if (candidates.length === 1) {
    finish(run, { operation: 'filter', outcome: 'skipped' });
    return candidates;
  }
  const reasons = filterReasons(candidates.map((c) => c.text), keepRepeats);
  const dropped = reasons.flatMap((reason, i): DroppedAnswer[] => {
    const { modelIndex } = candidates[i];
    return reason ? [{ candidate: i, reason, ...(modelIndex === undefined ? {} : { modelIndex }) }] : [];
  });
  finish(run, { operation: 'filter', outcome: 'applied', ...(dropped.length ? { dropped } : {}) });
  return candidates.filter((_, i) => reasons[i] === null);
}

/**
 * Apply the post-processing pipeline to model results, one step per entry, as
 * written. Failed results are ignored. An operation without its own model uses
 * the first model that answered. When more than one answer is left at the end,
 * they are combined as with `comb`. Pass `report` to collect what each step did.
 * Rejects only when aborted, or on a fallback when `parsedCommand.strict`.
 */
export async function applyPostProcessing(
  modelResults: Array<ModelQueryResult | string>,
  commands: Array<string | OperationSpec>,
  parsedCommand: PostProcessingContext,
  context: FlareContext,
  report?: OperationReport[],
  hooks?: OperationHooks
): Promise<string> {
  if (!Array.isArray(modelResults) || modelResults.length === 0) {
    throw new Error('No model results provided for post-processing');
  }

  let candidates: Candidate[] = modelResults.flatMap((r, modelIndex): Candidate[] => {
    if (typeof r === 'string') return [{ text: r }];
    return r.success && r.response !== undefined
      ? [{ text: r.response, modelIndex, model: r.model, answeredBy: r.answeredBy, substitute: r.substitute }]
      : [];
  });
  if (candidates.length === 0) {
    throw new Error('No successful model results to post-process');
  }
  // The first listed model that answered itself: one a stand-in answered for has just failed.
  // When stand-ins wrote every answer, the first stand-in is the model known to work.
  const own = candidates.find((c) => !c.substitute);
  const answered = own ? own.model : candidates[0].substitute;
  // `strict` needs the reports even when the caller wants none.
  const reports = report ?? [];

  for (const [index, step] of (commands ?? []).entries()) {
    throwIfAborted(context);
    const { name, model } = typeof step === 'string' ? { name: step, model: undefined } : step;
    const command: PostProcessingContext = { ...parsedCommand };
    if (answered) command.model = [answered];
    if (model) command[`${name as PostProcessingCommand}_model`] = model;
    const run: Run = { context, command, report: reports, hooks, index };
    const texts = () => candidates.map((c) => c.text);

    switch (name) {
      case 'sum':
        candidates = [{ text: await summarize(texts(), run) }];
        break;
      case 'vote':
        candidates = [{ ...(await vote(candidates, run)), ...(candidates.length > 1 ? { reduced: true } : {}) }];
        break;
      case 'comb':
        finish(run, { operation: 'comb', outcome: candidates.length > 1 ? 'applied' : 'skipped' });
        if (candidates.length > 1) candidates = [{ text: applyCombination(texts()) }];
        break;
      case 'diff':
        candidates = [{ text: await difference(texts(), run) }];
        break;
      case 'exp':
        candidates = [{ text: await expand(texts(), run) }];
        break;
      case 'filter':
        candidates = filter(candidates, run, commands.slice(index + 1).some((c) => (typeof c === 'string' ? c : c.name) === 'majority'));
        break;
      case 'majority':
        candidates = [{ ...majority(candidates, context.majorityAsked ?? modelResults.length, run), reduced: true }];
        break;
    }
  }

  return applyCombination(candidates.map((c) => c.text));
}
