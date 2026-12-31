/**
 * Post-processing operations for FLARE results.
 * All operations are isomorphic — model-calling ops require a FlareContext.
 *
 * The `parsedCommand` argument supplies the question (`command`), `system`,
 * `maxTokens`, `strict`, the models and any `*_model` override.
 */
import type { FlareContext } from '../config/context.js';
import type { OperationSpec, ParsedFlareCommand, PostProcessingCommand } from '../types/index.js';
import type { ChatResult, Usage } from '../relay/chat.js';
import { FlareApiError } from '../relay/errors.js';
import { queryModel, type ModelQueryOptions } from '../models/executeQuery.js';
import { abortReason } from '../relay/request.js';
import { postProcessingConfig } from '../config/defaults.js';
import { FlareStrictError } from '../core/errors.js';
import type { ModelQueryResult } from '../models/queryMultiple.js';
import { readChoice } from './vote.js';

export { readChoice } from './vote.js';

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
  model?: string;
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
  /** HTTP status of the failure; 0 when there was no response. */
  status?: number;
}

/** How the engine observes and limits the calls operations make. */
export interface OperationHooks {
  call?(operation: PostProcessingCommand, index: number, request: ModelQueryOptions): Promise<ChatResult>;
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
    message: `Strict mode: ${report.operation} failed (model ${report.model}): ${report.error}`,
    code: report.errorCode ?? 'operation_failed',
    status: report.status,
    model: report.model,
  });
}

/** Make an operation's model call. Resolves to null when it failed. */
async function callOperation(
  operation: PostProcessingCommand,
  request: ModelQueryOptions,
  run: Run,
  /** Added to the fallback report. */
  extra: Partial<OperationReport> = {}
): Promise<ChatResult | null> {
  const model = request.modelName;
  try {
    return run.hooks?.call
      ? await run.hooks.call(operation, run.index, request)
      : await queryModel(request, run.context);
  } catch (error: unknown) {
    throwIfAborted(run.context);
    fallBack(run, {
      operation,
      outcome: 'fallback',
      model,
      error: error instanceof Error ? error.message : String(error),
      ...(error instanceof FlareApiError ? { errorCode: error.code, status: error.status } : {}),
      ...extra,
    });
    return null;
  }
}

function applied(operation: PostProcessingCommand, model: string | undefined, answer: ChatResult): OperationReport {
  return {
    operation,
    outcome: 'applied',
    model,
    answeredBy: answer.model,
    ...(answer.usage ? { usage: answer.usage } : {}),
    ...(answer.finishReason === 'length' ? { finishReason: answer.finishReason } : {}),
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
  const answer = await callOperation(operation, { modelName, temp, prompt, system, maxTokens }, run);
  if (!answer) return fallback;
  finish(run, applied(operation, modelName, answer));
  return answer.content;
}

interface Candidate {
  text: string;
  modelIndex?: number;
  model?: string;
}

async function vote(candidates: Candidate[], run: Run): Promise<Candidate> {
  if (candidates.length === 1) {
    finish(run, { operation: 'vote', outcome: 'skipped' });
    return candidates[0];
  }
  const texts = candidates.map((c) => c.text);
  const { system } = run.command;
  const prompt =
    postProcessingConfig.voting.prompt +
    questionBlock(run.command) +
    (system ? `The answers had to follow these instructions:\n${system}\n\n` : '') +
    `Responses:\n${numbered(texts)}`;
  const modelName = operationModel('vote', run);
  const choose = (index: number): VoteChoice => {
    const { modelIndex, model } = candidates[index];
    return { candidate: index, ...(modelIndex === undefined ? {} : { modelIndex, model }) };
  };
  // No `system` or `max`: the judge's reply is a number, not part of the result.
  const request = { modelName, temp: postProcessingConfig.voting.temperature, prompt };
  const answer = await callOperation('vote', request, run, { choice: choose(0) });
  if (!answer) return candidates[0];

  const picked = readChoice(answer.content, texts);
  const index = picked ?? 0;
  // A cut-off reply from the judge does not cut off the chosen answer.
  const report = { ...applied('vote', modelName, { ...answer, finishReason: null }), choice: choose(index) };
  if (picked === null) {
    fallBack(run, {
      ...report,
      outcome: 'fallback',
      error: 'The judge did not say which response it chose',
      errorCode: 'vote_unreadable',
      status: 200,
    });
  } else {
    finish(run, report);
  }
  return candidates[index];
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
function filterReasons(responses: string[]): Array<DroppedAnswer['reason'] | null> {
  const sets = responses.map(words);
  const reasons = responses.map((response, i): DroppedAnswer['reason'] | null => {
    if (response.length < postProcessingConfig.filter.minLength) return 'short';
    for (let j = 0; j < i; j++) {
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

function filter(candidates: Candidate[], run: Run): Candidate[] {
  if (candidates.length === 1) {
    finish(run, { operation: 'filter', outcome: 'skipped' });
    return candidates;
  }
  const reasons = filterReasons(candidates.map((c) => c.text));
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
    return r.success && r.response !== undefined ? [{ text: r.response, modelIndex, model: r.model }] : [];
  });
  if (candidates.length === 0) {
    throw new Error('No successful model results to post-process');
  }
  const answered = candidates[0].model;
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
        candidates = [await vote(candidates, run)];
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
        candidates = filter(candidates, run);
        break;
    }
  }

  return applyCombination(candidates.map((c) => c.text));
}
