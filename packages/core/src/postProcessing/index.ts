/**
 * Post-processing operations for FLARE results.
 * All operations are isomorphic — model-calling ops require a FlareContext.
 */
import type { FlareContext } from '../config/context.js';
import type { ParsedFlareCommand, PostProcessingCommand } from '../types/index.js';
import type { Usage } from '../relay/chat.js';
import { FlareApiError } from '../relay/errors.js';
import { queryModel } from '../models/executeQuery.js';
import { abortReason } from '../relay/request.js';
import { postProcessingConfig } from '../config/defaults.js';
import type { ModelQueryResult } from '../models/queryMultiple.js';

export type PostProcessingContext = Partial<ParsedFlareCommand>;

/** Fallbacks must not turn a cancelled run into a result. */
function throwIfAborted(context: FlareContext): void {
  if (context.signal?.aborted) throw abortReason(context.signal);
}

/** What happened to one post-processing operation. */
export interface OperationReport {
  operation: PostProcessingCommand;
  /**
   * `applied`: it ran. `fallback`: its model call failed and the unprocessed
   * answer(s) were used instead. `skipped`: there was only one answer, so there
   * was nothing to do.
   */
  outcome: 'applied' | 'fallback' | 'skipped';
  /** The model asked, for operations that call one. */
  model?: string;
  /** The model that answered. */
  answeredBy?: string;
  usage?: Usage;
  /** Why it fell back. */
  error?: string;
  errorCode?: string;
  /** HTTP status of the failure; 0 when there was no response. */
  status?: number;
}

/** Make an operation's model call; on failure report it and return `fallback`. */
async function callOperation(
  operation: PostProcessingCommand,
  request: { modelName: string; temp: number; prompt: string },
  fallback: string,
  context: FlareContext,
  report?: OperationReport[]
): Promise<string> {
  const model = request.modelName;
  try {
    const { content, model: answeredBy, usage } = await queryModel(request, context);
    report?.push({ operation, outcome: 'applied', model, answeredBy, ...(usage ? { usage } : {}) });
    return content;
  } catch (error: unknown) {
    throwIfAborted(context);
    report?.push({
      operation,
      outcome: 'fallback',
      model,
      error: error instanceof Error ? error.message : String(error),
      ...(error instanceof FlareApiError ? { errorCode: error.code, status: error.status } : {}),
    });
    return fallback;
  }
}

/** Jaccard word similarity (0..1). */
export function calculateSimilarity(text1: string, text2: string): number {
  const words1 = new Set(text1.toLowerCase().split(/\s+/));
  const words2 = new Set(text2.toLowerCase().split(/\s+/));
  const intersection = new Set([...words1].filter((w) => words2.has(w)));
  const union = new Set([...words1, ...words2]);
  return union.size === 0 ? 0 : intersection.size / union.size;
}

/** Voting: use a model to select the best response. */
export async function applyVoting(
  responses: string[],
  parsedCommand: PostProcessingContext,
  context: FlareContext,
  report?: OperationReport[]
): Promise<string> {
  if (responses.length === 1) {
    report?.push({ operation: 'vote', outcome: 'skipped' });
    return responses[0];
  }

  const votingPrompt =
    postProcessingConfig.voting.prompt +
    responses.map((r, i) => `Response ${i + 1}:\n${r}`).join('\n\n---\n\n');

  const votingModel = parsedCommand.vote_model || parsedCommand.model?.[0] || context.provider.defaultModel;

  return callOperation(
    'vote',
    { modelName: votingModel, temp: postProcessingConfig.voting.temperature, prompt: votingPrompt },
    responses[0],
    context,
    report
  );
}

/** Summarization: combine and summarize responses. */
export async function applySummarization(
  responses: string[],
  parsedCommand: PostProcessingContext,
  context: FlareContext,
  report?: OperationReport[]
): Promise<string> {
  if (responses.length === 1) {
    report?.push({ operation: 'sum', outcome: 'skipped' });
    return responses[0];
  }

  const combinedText = responses.join('\n\n---\n\n');
  const prompt = postProcessingConfig.summarization.prompt + combinedText;
  const summaryModel = parsedCommand.sum_model || parsedCommand.model?.[0] || context.provider.defaultModel;

  return callOperation(
    'sum',
    { modelName: summaryModel, temp: postProcessingConfig.summarization.temperature, prompt },
    combinedText,
    context,
    report
  );
}

/** Combination: pure string concatenation. */
export function applyCombination(responses: string[]): string {
  const { separator, header } = postProcessingConfig.combination;
  return responses.length > 1 ? `${header}\n\n${responses.join(separator)}` : responses[0];
}

/** Difference analysis: highlight key differences between responses. */
export async function applyDifference(
  responses: string[],
  parsedCommand: PostProcessingContext,
  context: FlareContext,
  report?: OperationReport[]
): Promise<string> {
  if (responses.length < 2) {
    report?.push({ operation: 'diff', outcome: 'skipped' });
    return responses[0];
  }

  const diffPrompt =
    `Please analyze and highlight the key differences between these responses:\n\n` +
    responses.map((r, i) => `Response ${i + 1}:\n${r}`).join('\n\n---\n\n') +
    `\n\nProvide a summary that highlights what's different between these responses.`;

  const diffModel = parsedCommand.diff_model || parsedCommand.model?.[0] || context.provider.defaultModel;

  return callOperation(
    'diff',
    { modelName: diffModel, temp: 0.5, prompt: diffPrompt },
    responses.join('\n\n---\n\n'),
    context,
    report
  );
}

/** Expansion: expand a response with additional detail. */
export async function applyExpansion(
  responses: string[],
  parsedCommand: PostProcessingContext,
  context: FlareContext,
  report?: OperationReport[]
): Promise<string> {
  const baseResponse = responses[0];
  const expansionModel = parsedCommand.exp_model || parsedCommand.model?.[0] || context.provider.defaultModel;

  const expansionPrompt =
    responses.length === 1
      ? `Please expand on and provide additional details for the following response:\n\n${baseResponse}`
      : `Please expand on the first response using insights from the additional responses:\n\nBase Response:\n${baseResponse}\n\nAdditional Context:\n${responses.slice(1).join('\n\n---\n\n')}`;

  return callOperation(
    'exp',
    { modelName: expansionModel, temp: 0.7, prompt: expansionPrompt },
    baseResponse,
    context,
    report
  );
}

/** Filtering: remove short/duplicate responses. */
export function applyFiltering(responses: string[]): string[] {
  if (responses.length === 1) return responses;

  const filtered = responses.filter((response, index) => {
    if (response.length < 20) return false;
    for (let i = 0; i < index; i++) {
      if (calculateSimilarity(response, responses[i]) > 0.9) return false;
    }
    return true;
  });

  return filtered.length === 0 ? responses : filtered;
}

/**
 * Apply the post-processing pipeline to model results. Failed results are
 * ignored. When more than one answer is left at the end (no reducing operation),
 * they are combined as with `comb`. Pass `report` to collect what each operation did.
 */
export async function applyPostProcessing(
  modelResults: Array<ModelQueryResult | string>,
  commands: string[],
  parsedCommand: PostProcessingContext,
  context: FlareContext,
  report?: OperationReport[]
): Promise<string> {
  if (!Array.isArray(modelResults) || modelResults.length === 0) {
    throw new Error('No model results provided for post-processing');
  }

  let currentResults: string[] = modelResults.flatMap((r) => {
    if (typeof r === 'string') return [r];
    return r.success && r.response !== undefined ? [r.response] : [];
  });
  if (currentResults.length === 0) {
    throw new Error('No successful model results to post-process');
  }

  for (const command of commands ?? []) {
    try {
      switch (command) {
        case 'sum':
          currentResults = [await applySummarization(currentResults, parsedCommand, context, report)];
          break;
        case 'vote':
          currentResults = [await applyVoting(currentResults, parsedCommand, context, report)];
          break;
        case 'comb':
          report?.push({ operation: 'comb', outcome: currentResults.length > 1 ? 'applied' : 'skipped' });
          currentResults = [applyCombination(currentResults)];
          break;
        case 'diff':
          currentResults = [await applyDifference(currentResults, parsedCommand, context, report)];
          break;
        case 'exp':
          currentResults = [await applyExpansion(currentResults, parsedCommand, context, report)];
          break;
        case 'filter':
          report?.push({ operation: 'filter', outcome: currentResults.length > 1 ? 'applied' : 'skipped' });
          currentResults = applyFiltering(currentResults);
          break;
      }
    } catch {
      // Continue with existing results on failure
      throwIfAborted(context);
    }
  }

  return applyCombination(currentResults);
}
