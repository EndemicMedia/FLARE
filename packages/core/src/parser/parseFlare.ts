/**
 * Parse a FLARE command string into a structured object.
 *
 * Example: { flare model:auto,auto:fast temp:0.8 vote `Explain quantum computing` }
 */
import type { ParsedFlareCommand, PostProcessingCommand } from '../types/index.js';
import { patterns, defaults, postProcessingCommands, validation } from './patterns.js';
import { unescapeFlarePrompt } from './escape.js';
import { closingBrace } from './braces.js';

const SYNTAX_ERROR = 'Invalid FLARE command syntax. Expected: { flare model:name temp:0.8 vote `prompt` }';
const NESTED_ERROR = 'Nested FLARE commands are not supported';
const NO_MODEL_ERROR = 'At least one model must be specified in FLARE command';
/** Plain decimal notation: no hex, exponent or Infinity. */
const DECIMAL = /^[+-]?(\d+(\.\d*)?|\.\d+)$/;

export function parseFlareCommand(commandString: string): ParsedFlareCommand {
  if (!commandString || typeof commandString !== 'string') {
    throw new Error('Invalid FLARE command: must be a non-empty string');
  }

  const match = commandString.match(patterns.flareCommand);
  if (!match) {
    // A second command opening means someone tried to nest (or pass two).
    const openings = commandString.split(patterns.flareStart).length - 1;
    if (openings > 1 && isNested(commandString)) throw new Error(NESTED_ERROR);
    if (/^\s*\{\s*flare\s+`(?:\\[\s\S]|[^\\`])+`\s*\}\s*$/.test(commandString)) {
      throw new Error(NO_MODEL_ERROR);
    }
    throw new Error(SYNTAX_ERROR);
  }

  const [, parametersString, rawPrompt] = match;

  // Escaped braces (`\{ flare`) do not match: the backslash precedes the brace.
  if (/(?<!\\)(?:\\\\)*\{\s*flare\s/.test(rawPrompt)) {
    throw new Error(NESTED_ERROR);
  }

  const trimmedPrompt = unescapeFlarePrompt(rawPrompt).trim();
  if (!trimmedPrompt) {
    throw new Error('FLARE command cannot have empty prompt');
  }

  const parsed: ParsedFlareCommand = {
    model: [...defaults.model],
    temp: defaults.temperature,
    postProcessing: [...defaults.postProcessing] as PostProcessingCommand[],
    command: trimmedPrompt,
  };

  let hasTemp = false;
  const addOperation = (name: PostProcessingCommand) => {
    if (!parsed.postProcessing.includes(name)) parsed.postProcessing.push(name);
  };

  for (const param of parametersString.trim().split(patterns.parameterSplit)) {
    if (!param) continue;

    const separatorIndex = param.indexOf(':');
    if (separatorIndex === -1) {
      // Standalone post-processing keyword (e.g. "vote")
      if (!postProcessingCommands.has(param)) {
        throw new Error(`Unknown FLARE parameter: ${param}`);
      }
      addOperation(param as PostProcessingCommand);
      continue;
    }

    const key = param.substring(0, separatorIndex);
    const value = param.substring(separatorIndex + 1);
    const known = key === 'model' || key === 'temp' || key === 'temperature' || postProcessingCommands.has(key);
    if (!known) throw new Error(`Unknown FLARE parameter: ${key || param}`);
    if (!value) throw new Error(`Missing value for FLARE parameter: ${key}`);

    switch (key) {
      case 'model': {
        if (parsed.model.length > 0) {
          throw new Error('Duplicate model parameter: list the models as model:a,b');
        }
        parsed.model = value.split(',').filter((m) => m.length > 0);
        if (parsed.model.length === 0) {
          throw new Error('At least one model must be specified');
        }
        break;
      }
      case 'temp':
      case 'temperature': {
        if (hasTemp) throw new Error('Duplicate temperature parameter');
        hasTemp = true;
        const tempValue = Number(value);
        if (!DECIMAL.test(value) || !Number.isFinite(tempValue)) {
          throw new Error(`Invalid temperature value: ${value} (must be a number)`);
        }
        if (tempValue < validation.temperature.min || tempValue > validation.temperature.max) {
          throw new Error(`Temperature must be between ${validation.temperature.min} and ${validation.temperature.max}`);
        }
        parsed.temp = tempValue;
        break;
      }
      default: {
        if (value === 'true' || value === 'false') {
          throw new Error(`Invalid model for ${key}: ${value} (write ${key} on its own, or ${key}:model)`);
        }
        addOperation(key as PostProcessingCommand);
        const modelKey = `${key}_model` as `${string}_model`;
        if (parsed[modelKey] !== undefined && parsed[modelKey] !== value) {
          throw new Error(`Conflicting models for ${key}: ${parsed[modelKey]} and ${value}`);
        }
        parsed[modelKey] = value;
      }
    }
  }

  if (parsed.model.length === 0) {
    throw new Error(NO_MODEL_ERROR);
  }

  return parsed;
}

/** True when a command opens before the braces of the first one are closed. */
function isNested(text: string): boolean {
  const first = text.search(patterns.flareStart);
  const end = closingBrace(text, first);
  const inner = text.slice(first + 1, end === -1 ? text.length : end);
  return patterns.flareStart.test(inner);
}

/**
 * Validate a parsed FLARE command and throw on invalid state.
 */
export function validateParsedCommand(parsed: ParsedFlareCommand): void {
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Invalid parsed command object');
  }
  if (!Array.isArray(parsed.model) || parsed.model.length === 0) {
    throw new Error('At least one model must be specified');
  }
  if (typeof parsed.temp !== 'number' || parsed.temp < validation.temperature.min || parsed.temp > validation.temperature.max) {
    throw new Error(`Temperature must be between ${validation.temperature.min} and ${validation.temperature.max}`);
  }
  if (!parsed.command || typeof parsed.command !== 'string' || parsed.command.trim() === '') {
    throw new Error('Command prompt cannot be empty');
  }
  if (!Array.isArray(parsed.postProcessing)) {
    throw new Error('Post-processing must be an array');
  }
  for (const cmd of parsed.postProcessing) {
    if (!postProcessingCommands.has(cmd)) {
      throw new Error(`Unknown post-processing command: ${cmd}`);
    }
  }
}
