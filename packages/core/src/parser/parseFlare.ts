/**
 * Parse one FLARE command. See docs/LANGUAGE.md.
 *
 * Example: { flare model:auto,auto:fast temp:0.8 vote `Explain quantum computing` }
 */
import type {
  FlareAst,
  FlareParamNode,
  OperationSpec,
  ParsedFlareCommand,
  PostProcessingCommand,
  Reference,
} from '../types/index.js';
import { patterns, defaults, modelOperations, postProcessingCommands, validation } from './patterns.js';
import { FlareParseError, type FlareParseErrorCode } from './errors.js';
import { scanCommand, type RawParam, type RawString } from './scanner.js';
import { matchingBraces } from './braces.js';

const SYNTAX_ERROR = 'Invalid FLARE command syntax. Expected: { flare model:name temp:0.8 vote `prompt` }';
const NESTED_ERROR = 'Nested FLARE commands are not supported';
/** Plain decimal notation: no hex, exponent or Infinity. */
const DECIMAL = /^[+-]?(\d+(\.\d*)?|\.\d+)$/;
/** Tried at each `{` inside a string. */
const NESTED_AT = /\{\s*flare\s/y;
const REFERENCE_AT = new RegExp(patterns.reference.source, 'y');
const PARAMETERS = new Set(['model', 'temp', 'temperature', 'max', 'system', 'let', 'first', 'check']);

/**
 * Unescape and trim a backtick string, refusing what may not appear unescaped
 * and noting where it refers to other results.
 */
function readText(source: string, { raw, start }: RawString, field: Reference['in']) {
  const refs: Reference[] = [];
  let text = '';
  let copied = 0;
  const special = /[\\{]/g;
  let match: RegExpExecArray | null;
  while ((match = special.exec(raw))) {
    const at = match.index;
    if (raw[at] === '\\') {
      // `\\`, `` \` `` and `\{` drop the backslash; any other one is kept.
      if ('\\`{'.includes(raw[at + 1] ?? ' ')) {
        text += raw.slice(copied, at) + raw[at + 1];
        copied = special.lastIndex = at + 2;
      }
      continue;
    }
    const offset = start + 1 + at;
    NESTED_AT.lastIndex = at;
    if (NESTED_AT.test(raw)) {
      throw new FlareParseError('nested_command', NESTED_ERROR, source, offset, offset + 1);
    }
    REFERENCE_AT.lastIndex = at;
    const reference = REFERENCE_AT.exec(raw);
    if (reference) {
      const from = text.length + at - copied;
      refs.push({ name: reference[1], in: field, start: from, end: from + reference[0].length });
    }
  }
  text += raw.slice(copied);
  const lead = text.length - text.trimStart().length;
  for (const ref of refs) {
    ref.start -= lead;
    ref.end -= lead;
  }
  return { text: text.trim(), refs };
}

/** Offset of a command opened before the first one is closed, or -1. */
function nestedAt(text: string): number {
  const first = text.search(patterns.flareStart);
  if (first === -1) return -1;
  const end = matchingBraces(text).get(first);
  const inner = text.slice(first + 1, end ?? text.length).search(patterns.flareStart);
  return inner === -1 ? -1 : first + 1 + inner;
}

function syntaxError(source: string, code: FlareParseErrorCode, at: number): FlareParseError {
  const nested = nestedAt(source);
  if (nested !== -1) {
    return new FlareParseError('nested_command', NESTED_ERROR, source, nested, nested + 1);
  }
  const hint =
    code === 'unterminated_string'
      ? ' (a backtick string is not closed)'
      : code === 'missing_prompt'
        ? ' (the prompt is missing)'
        : '';
  // At the end of the input the last character is marked, so there is something to underline.
  const from = at < source.length ? at : Math.max(0, source.length - 1);
  return new FlareParseError(code, SYNTAX_ERROR + hint, source, from, Math.min(from + 1, source.length));
}

/** Parse exactly one command into an AST with positions. Throws FlareParseError. */
export function parseFlare(source: string): FlareAst {
  if (typeof source !== 'string' || !source.trim()) {
    throw new FlareParseError('empty_input', 'Invalid FLARE command: must be a non-empty string');
  }
  const start = source.length - source.trimStart().length;
  const scanned = scanCommand(source, start);
  if (!scanned.ok) throw syntaxError(source, scanned.code, scanned.at);
  if (source.slice(scanned.end).trim()) throw syntaxError(source, 'syntax', scanned.end);

  const promptSpan = { start: scanned.prompt.start + 1, end: scanned.prompt.end - 1 };
  const { text: prompt, refs } = readText(source, scanned.prompt, 'prompt');
  if (!prompt) {
    throw new FlareParseError(
      'empty_prompt',
      'Invalid FLARE command syntax: FLARE command cannot have empty prompt',
      source,
      scanned.prompt.start,
      scanned.prompt.end
    );
  }

  const ast: FlareAst = {
    type: 'command',
    start,
    end: scanned.end,
    promptSpan,
    params: [],
    model: [...defaults.model],
    strict: false,
    operations: [],
    prompt,
  };
  const seen = new Set<string>();
  for (const param of scanned.params) ast.params.push(readParam(source, param, ast, seen));
  // System references come first, then those of the prompt.
  if (refs.length > 0) ast.refs = [...(ast.refs ?? []), ...refs];
  checkEscalation(source, ast);
  return ast;
}

/** `first:` needs two models that may agree, or one and a `check:`. */
function checkEscalation(source: string, ast: FlareAst): void {
  const problem =
    ast.check !== undefined && !ast.first
      ? 'check: judges the answer of first:, which is missing'
      : ast.first && ast.first.length !== (ast.check === undefined ? 2 : 1)
        ? 'Write first:a,b (go on when the two disagree) or first:a check:judge'
        : undefined;
  if (!problem) return;
  const node = ast.params.find((p) => p.key === (ast.first ? 'first' : 'check'))!;
  throw new FlareParseError('invalid_escalation', problem, source, node.start, node.end);
}

/** Apply one parameter to the AST and return its node. */
function readParam(source: string, raw: RawParam, ast: FlareAst, seen: Set<string>): FlareParamNode {
  const fail = (code: FlareParseErrorCode, message: string): never => {
    throw new FlareParseError(code, message, source, raw.start, raw.end);
  };
  const colon = raw.word.indexOf(':');
  const key = colon === -1 ? raw.word : raw.word.slice(0, colon);
  const isOperation = postProcessingCommands.has(key);
  if (!isOperation && !PARAMETERS.has(key) && key !== 'strict' && key !== 'exact') {
    fail('unknown_parameter', `Unknown FLARE parameter: ${key || raw.word}`);
  }
  const once = (name: string, message: string) => {
    if (seen.has(name)) fail('duplicate_parameter', message);
    seen.add(name);
  };

  const node: FlareParamNode = { key, start: raw.start, end: raw.end };
  if (colon === -1) {
    if (key === 'strict') {
      once('strict', 'Duplicate strict parameter');
      ast.strict = true;
    } else if (key === 'exact') {
      once('exact', 'Duplicate exact parameter');
      ast.exact = true;
    } else if (isOperation) {
      ast.operations.push({ name: key as PostProcessingCommand });
    } else {
      fail('missing_value', `Missing value for FLARE parameter: ${key}`);
    }
    return node;
  }

  if (key === 'strict' || key === 'exact') fail('unexpected_value', `${key} takes no value`);
  let value = raw.word.slice(colon + 1);
  if (raw.string) {
    if (key !== 'system') fail('unexpected_value', `${key} does not take a backtick string`);
    const read = readText(source, raw.string, 'system');
    value = read.text;
    if (read.refs.length > 0) ast.refs = read.refs;
    node.valueSpan = { start: raw.string.start, end: raw.string.end };
    if (!value) fail('empty_system', 'The system prompt cannot be empty');
  } else {
    if (!value) fail('missing_value', `Missing value for FLARE parameter: ${key}`);
    if (key === 'system') fail('unexpected_value', 'system takes a backtick string: system:`...`');
    node.valueSpan = { start: raw.start + colon + 1, end: raw.end };
  }
  node.value = value;

  switch (key) {
    case 'model': {
      once('model', 'Duplicate model parameter: list the models as model:a,b');
      ast.model = value.split(',').filter((m) => m.length > 0);
      if (ast.model.length === 0) fail('no_model', 'At least one model must be specified');
      break;
    }
    case 'temp':
    case 'temperature': {
      once('temp', 'Duplicate temperature parameter');
      const temp = Number(value);
      if (!DECIMAL.test(value) || !Number.isFinite(temp)) {
        fail('invalid_temperature', `Invalid temperature value: ${value} (must be a number)`);
      }
      const { min, max } = validation.temperature;
      if (temp < min || temp > max) fail('temperature_out_of_range', `Temperature must be between ${min} and ${max}`);
      ast.temp = temp;
      break;
    }
    case 'max': {
      once('max', 'Duplicate max parameter');
      const maxTokens = Number(value);
      if (!/^\d+$/.test(value) || !Number.isSafeInteger(maxTokens) || maxTokens < 1) {
        fail('invalid_max_tokens', `Invalid max value: ${value} (must be a positive whole number of tokens)`);
      }
      ast.maxTokens = maxTokens;
      break;
    }
    case 'system': {
      once('system', 'Duplicate system parameter');
      ast.system = value;
      break;
    }
    case 'let': {
      once('let', 'Duplicate let parameter');
      if (!patterns.name.test(value)) {
        fail('invalid_name', `Invalid name: ${value} (letters, digits, _ or -, not starting with a digit or -)`);
      }
      ast.name = value;
      break;
    }
    case 'first': {
      once('first', 'Duplicate first parameter: list the models as first:a,b');
      ast.first = value.split(',').filter((m) => m.length > 0);
      if (ast.first.length === 0) fail('no_model', 'first: lists no model');
      break;
    }
    case 'check': {
      once('check', 'Duplicate check parameter');
      if (!patterns.modelId.test(value) || value.includes(',')) {
        fail('invalid_model', `Invalid model for check: ${value} (check takes one model id)`);
      }
      ast.check = value;
      break;
    }
    default: {
      if (!modelOperations.has(key)) {
        fail('unexpected_value', `${key} does not call a model: write it on its own`);
      }
      if (!patterns.modelId.test(value)) {
        fail('invalid_model', `Invalid model for ${key}: ${value} (an operation takes one model id)`);
      }
      if (value === 'true' || value === 'false') {
        fail('invalid_model', `Invalid model for ${key}: ${value} (write ${key} on its own, or ${key}:model)`);
      }
      ast.operations.push({ name: key as PostProcessingCommand, model: value });
    }
  }
  return node;
}

/** The `*_model` fields, and whether they can express every per-operation model. */
function operationModels(operations: OperationSpec[]) {
  const models: Record<`${string}_model`, string> = {};
  let lossy = false;
  const firstUse = new Map<string, string | undefined>();
  for (const { name, model } of operations) {
    if (firstUse.has(name) && firstUse.get(name) !== model) {
      // A bare repeat beside a named one is only lossy if the named one came first.
      if (firstUse.get(name) !== undefined || model !== undefined) lossy = true;
    }
    firstUse.set(name, model);
    if (model !== undefined) models[`${name}_model`] ??= model;
  }
  return { models, lossy };
}

/**
 * Parse a command into the flat shape. Use `parseFlare` for positions, the
 * written temperature and per-step models.
 */
export function parseFlareCommand(commandString: string): ParsedFlareCommand {
  const ast = parseFlare(commandString);
  const { models, lossy } = operationModels(ast.operations);
  return {
    model: ast.model,
    temp: ast.temp ?? defaults.temperature,
    postProcessing: ast.operations.map((o) => o.name),
    command: ast.prompt,
    ...(ast.maxTokens === undefined ? {} : { maxTokens: ast.maxTokens }),
    ...(ast.system === undefined ? {} : { system: ast.system }),
    ...(ast.strict ? { strict: true } : {}),
    ...(ast.exact ? { exact: true } : {}),
    ...(ast.name === undefined ? {} : { name: ast.name }),
    ...(ast.refs ? { refs: ast.refs } : {}),
    ...(ast.first ? { first: ast.first } : {}),
    ...(ast.check === undefined ? {} : { check: ast.check }),
    ...(lossy ? { operations: ast.operations } : {}),
    ...models,
  };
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
