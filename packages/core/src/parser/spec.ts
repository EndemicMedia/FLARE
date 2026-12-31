/**
 * Checks for a command given as data rather than text.
 */
import type { FlareSpec, FlareSpecInput } from '../types/index.js';
import { defaults, modelOperations, patterns, postProcessingCommands, validation } from './patterns.js';
import { FlareParseError, type FlareParseErrorCode } from './errors.js';

function fail(code: FlareParseErrorCode, message: string): never {
  throw new FlareParseError(code, message);
}

function checkModel(model: unknown): void {
  if (typeof model !== 'string' || !patterns.modelId.test(model)) {
    fail('invalid_model', `Invalid model id: "${String(model)}"`);
  }
}

/** Validate, trim the strings and fill in the defaults. Throws FlareParseError. */
export function toFlareSpec(input: FlareSpecInput): FlareSpec {
  if (!input || typeof input !== 'object') fail('empty_input', 'Invalid FLARE command: expected a command object');
  const { temp, maxTokens, strict = false, operations = [] } = input;

  const prompt = typeof input.prompt === 'string' ? input.prompt.trim() : '';
  if (!prompt) fail('empty_prompt', 'FLARE command cannot have empty prompt');

  const model = input.model ?? [...defaults.model];
  if (!Array.isArray(model) || model.length === 0) fail('no_model', 'At least one model must be specified');
  model.forEach(checkModel);

  if (temp !== undefined) {
    if (typeof temp !== 'number' || !Number.isFinite(temp)) {
      fail('invalid_temperature', `Invalid temperature value: ${temp} (must be a number)`);
    }
    const { min, max } = validation.temperature;
    if (temp < min || temp > max) fail('temperature_out_of_range', `Temperature must be between ${min} and ${max}`);
  }
  if (maxTokens !== undefined && !(Number.isSafeInteger(maxTokens) && maxTokens > 0)) {
    fail('invalid_max_tokens', `Invalid max value: ${maxTokens} (must be a positive whole number of tokens)`);
  }
  if (input.system !== undefined && typeof input.system !== 'string') {
    fail('unexpected_value', 'The system prompt must be a string');
  }
  const system = input.system?.trim();
  if (system === '') fail('empty_system', 'The system prompt cannot be empty');
  if (typeof strict !== 'boolean') fail('unexpected_value', 'strict must be true or false');

  if (!Array.isArray(operations)) fail('unknown_operation', 'Operations must be an array');
  for (const operation of operations) {
    if (!operation || !postProcessingCommands.has(operation.name)) {
      fail('unknown_operation', `Unknown post-processing command: ${operation?.name}`);
    }
    if (operation.model === undefined) continue;
    checkModel(operation.model);
    if (!modelOperations.has(operation.name)) {
      fail('unexpected_value', `${operation.name} does not call a model: write it on its own`);
    }
    if (operation.model === 'true' || operation.model === 'false') {
      fail('invalid_model', `Invalid model for ${operation.name}: ${operation.model}`);
    }
  }

  return {
    model: [...model],
    ...(temp === undefined ? {} : { temp }),
    ...(maxTokens === undefined ? {} : { maxTokens }),
    ...(system === undefined ? {} : { system }),
    strict,
    operations: operations.map(({ name, model: own }) => (own === undefined ? { name } : { name, model: own })),
    prompt,
  };
}
