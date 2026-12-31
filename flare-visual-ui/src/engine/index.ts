/**
 * Client-side FLARE execution engine — public API.
 * Delegates to @flare/core for parsing, querying and post-processing.
 */
import { executeFlareCommand as coreExecute, type FlareExecutionResult } from '@flare/core';
import { createEngineContext, type EngineOptions } from './provider';

/** Execute a flat FLARE command with the browser's provider settings. */
export async function executeFlareCommand(
  command: Parameters<typeof coreExecute>[0],
  options: EngineOptions = {}
): Promise<FlareExecutionResult> {
  return coreExecute(command, createEngineContext(options));
}

export type { FlareExecutionResult, FlareEvent, ModelQueryResult, ParsedFlareCommand, PostProcessingCommand } from '@flare/core';
export { parseFlareCommand, validateParsedCommand, postProcessingCommands } from '@flare/core';
export {
  generateImage,
  DEFAULT_IMAGE_MODEL,
  clampDimension,
  clampSeed,
  imageCount,
  type ImageGenerationOptions,
} from './imageGeneration';
export { getApiKey, setApiKey, clearApiKey } from './apiKey';
export { describeError } from './errorMessage';
export type { EngineOptions } from './provider';
