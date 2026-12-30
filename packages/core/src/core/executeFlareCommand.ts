/**
 * Main FLARE execution orchestrator.
 * parse → query models → post-process → return result.
 */
import type { FlareContext } from '../config/context.js';
import type { ModelQueryResult } from '../models/queryMultiple.js';
import { parseFlareCommand, validateParsedCommand } from '../parser/index.js';
import { queryMultipleModels } from '../models/queryMultiple.js';
import { FlareApiError } from '../relay/errors.js';
import { applyPostProcessing, type OperationReport } from '../postProcessing/index.js';

export interface FlareExecutionResult {
  result: string;
  /** One entry per requested model, in command order, answered or failed. */
  modelResponses: ModelQueryResult[];
  /** One entry per post-processing operation, in the order they ran. */
  operations: OperationReport[];
}

/**
 * Execute a FLARE command string end-to-end.
 *
 * Example:
 * ```ts
 * const ctx = createContext({ apiKey: process.env.RELAY_API_KEY });
 * const { result } = await executeFlareCommand('{ flare model:auto vote `Explain AI` }', ctx);
 * ```
 */
export async function executeFlareCommand(
  command: string,
  context: FlareContext
): Promise<FlareExecutionResult> {
  const parsed = parseFlareCommand(command);
  validateParsedCommand(parsed);

  const modelResponses = await queryMultipleModels(
    parsed.model,
    parsed.command,
    parsed.temp,
    context
  );

  const successful = modelResponses.filter((r) => r.success);
  if (successful.length === 0) {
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
  const result = await applyPostProcessing(successful, parsed.postProcessing, parsed, context, operations);

  return { result, modelResponses, operations };
}
