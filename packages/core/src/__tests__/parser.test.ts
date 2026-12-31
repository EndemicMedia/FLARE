import { describe, it, expect, vi } from 'vitest';
import {
  parseFlareCommand,
  validateParsedCommand,
  extractFlareCommands,
  extractAndParseFlareCommands,
  countFlareCommands,
  hasFlareCommands,
  replaceFlareCommandsInText,
  postProcessingCommands,
  escapeFlarePrompt,
  findFlareCommands,
} from '../parser/index.js';

describe('parseFlareCommand', () => {
  it('parses a basic command with model and prompt', () => {
    const result = parseFlareCommand('{ flare model:openai `Hello world` }');
    expect(result.model).toEqual(['openai']);
    expect(result.command).toBe('Hello world');
    expect(result.temp).toBe(1.0);
    expect(result.postProcessing).toEqual([]);
  });

  it('parses multiple models', () => {
    const result = parseFlareCommand('{ flare model:openai,mistral,gpt2 `test` }');
    expect(result.model).toEqual(['openai', 'mistral', 'gpt2']);
  });

  it('parses temperature', () => {
    const result = parseFlareCommand('{ flare model:openai temp:0.8 `test` }');
    expect(result.temp).toBe(0.8);
  });

  it('parses post-processing commands', () => {
    const result = parseFlareCommand('{ flare model:openai vote sum `test` }');
    expect(result.postProcessing).toContain('vote');
    expect(result.postProcessing).toContain('sum');
  });

  it('parses post-processing with model override', () => {
    const result = parseFlareCommand('{ flare model:openai sum:mistral `test` }');
    expect(result.postProcessing).toContain('sum');
    expect((result as any).sum_model).toBe('mistral');
  });

  it('throws on empty string', () => {
    expect(() => parseFlareCommand('')).toThrow();
  });

  it('throws on invalid syntax', () => {
    expect(() => parseFlareCommand('not a flare command')).toThrow(/syntax/i);
  });

  it('throws on empty prompt (backticks with nothing inside)', () => {
    expect(() => parseFlareCommand('{ flare model:openai `` }')).toThrow(/syntax/i);
  });

  it('throws on temperature out of range', () => {
    expect(() => parseFlareCommand('{ flare model:openai temp:3.0 `test` }')).toThrow(/between/);
  });

  it('throws on invalid temperature value', () => {
    expect(() => parseFlareCommand('{ flare model:openai temp:abc `test` }')).toThrow(/must be a number/);
  });

  it('accepts temperature keyword', () => {
    const result = parseFlareCommand('{ flare model:openai temperature:0.5 `test` }');
    expect(result.temp).toBe(0.5);
  });
});

describe('validateParsedCommand', () => {
  it('passes for valid command', () => {
    const parsed = parseFlareCommand('{ flare model:openai `test` }');
    expect(() => validateParsedCommand(parsed)).not.toThrow();
  });

  it('throws on empty model array', () => {
    expect(() => validateParsedCommand({ model: [], temp: 1.0, postProcessing: [], command: 'test' })).toThrow(/model/i);
  });

  it('throws on empty command', () => {
    expect(() => validateParsedCommand({ model: ['openai'], temp: 1.0, postProcessing: [], command: '' })).toThrow(/empty/i);
  });

  it('throws on invalid post-processing command', () => {
    expect(() => validateParsedCommand({ model: ['openai'], temp: 0.7, postProcessing: ['invalid_cmd'], command: 'test' })).toThrow(/Unknown post-processing command: invalid_cmd/);
  });

  it('throws on invalid temperature', () => {
    expect(() => validateParsedCommand({ model: ['openai'], temp: -1, postProcessing: [], command: 'test' })).toThrow(/Temperature must be between/);
  });
});

describe('postProcessingCommands', () => {
  it('contains all expected commands', () => {
    expect(postProcessingCommands.has('sum')).toBe(true);
    expect(postProcessingCommands.has('comb')).toBe(true);
    expect(postProcessingCommands.has('vote')).toBe(true);
    expect(postProcessingCommands.has('diff')).toBe(true);
    expect(postProcessingCommands.has('exp')).toBe(true);
    expect(postProcessingCommands.has('filter')).toBe(true);
  });
});

describe('extractFlareCommands', () => {
  it('extracts multiple commands from text', () => {
    const text = 'Some text { flare model:openai `prompt1` } more text { flare model:mistral `prompt2` }';
    const commands = extractFlareCommands(text);
    expect(commands).toHaveLength(2);
    expect(commands[0]).toContain('prompt1');
    expect(commands[1]).toContain('prompt2');
  });

  it('returns empty array for no commands', () => {
    expect(extractFlareCommands('no commands here')).toEqual([]);
  });

  it('returns empty array for empty/null input', () => {
    expect(extractFlareCommands('')).toEqual([]);
    expect(extractFlareCommands(null as any)).toEqual([]);
  });
});

describe('extractAndParseFlareCommands', () => {
  it('extracts and parses valid commands', () => {
    const text = '{ flare model:openai `hello` } and { flare model:mistral temp:0.5 `world` }';
    const results = extractAndParseFlareCommands(text);
    expect(results).toHaveLength(2);
    expect(results[0].model).toEqual(['openai']);
    expect(results[0].command).toBe('hello');
    expect(results[1].model).toEqual(['mistral']);
    expect(results[1].temp).toBe(0.5);
  });

  it('sets _originalText and _index', () => {
    const text = '{ flare model:openai `test` }';
    const results = extractAndParseFlareCommands(text);
    expect(results[0]._originalText).toBe(text);
    expect(results[0]._index).toBe(0);
  });

  it('skips invalid commands and keeps the original positions', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const text = '{ flare model:a temp:9 `bad` } and { flare model:b `good` }';
    const results = extractAndParseFlareCommands(text);
    expect(results).toHaveLength(1);
    expect(results[0]._index).toBe(1);
    vi.restoreAllMocks();
  });
});

describe('countFlareCommands', () => {
  it('counts commands in text', () => {
    const text = '{ flare model:a `1` } text { flare model:b `2` } more { flare model:c `3` }';
    expect(countFlareCommands(text)).toBe(3);
  });

  it('returns 0 for no commands', () => {
    expect(countFlareCommands('no commands')).toBe(0);
  });

  it('returns 0 for empty input', () => {
    expect(countFlareCommands('')).toBe(0);
  });
});

describe('hasFlareCommands', () => {
  it('returns true when commands exist', () => {
    expect(hasFlareCommands('text { flare model:openai `test` } more')).toBe(true);
  });

  it('returns false when no commands', () => {
    expect(hasFlareCommands('just plain text')).toBe(false);
  });

  it('returns false for empty input', () => {
    expect(hasFlareCommands('')).toBe(false);
  });
});

describe('replaceFlareCommandsInText', () => {
  it('replaces commands with results', () => {
    const text = 'Before { flare model:openai `hello` } After';
    const result = replaceFlareCommandsInText(text, ['REPLACED']);
    expect(result).toBe('Before REPLACED After');
  });

  it('replaces multiple commands in order', () => {
    const text = '{ flare model:a `1` } and { flare model:b `2` }';
    const result = replaceFlareCommandsInText(text, ['FIRST', 'SECOND']);
    expect(result).toBe('FIRST and SECOND');
  });

  it('returns original text when no results provided', () => {
    const text = 'some text { flare model:a `1` }';
    expect(replaceFlareCommandsInText(text, [])).toBe(text);
  });

  it('returns original text for empty input', () => {
    expect(replaceFlareCommandsInText('', ['x'])).toBe('');
  });
});

describe('strict grammar', () => {
  it.each([
    ['{ flare model:a votee `x` }', /Unknown FLARE parameter: votee/],
    ['{ flare model:a, b `x` }', /Unknown FLARE parameter: b/],
    ['{ flare model:a seed:1 `x` }', /Unknown FLARE parameter: seed/],
    ['{ flare model:a vote: `x` }', /Missing value/],
    ['{ flare model:a model:b `x` }', /Duplicate model/],
    ['{ flare model:a temp:1 temperature:2 `x` }', /Duplicate temperature/],
    ['{ flare model:a temp:0.5abc `x` }', /must be a number/],
  ])('rejects %s', (command, message) => {
    expect(() => parseFlareCommand(command)).toThrow(message);
  });

  it.each([
    ['{ flare model:a temp:0x1 `x` }', /must be a number/],
    ['{ flare model:a temp:1e0 `x` }', /must be a number/],
    ['{ flare model:a temp:0b1 `x` }', /must be a number/],
    ['{ flare model:a vote:true `x` }', /Invalid model for vote: true/],
    ['{ flare model:a sum:false `x` }', /Invalid model for sum: false/],
    ['{ flare model:, `hi` }', /At least one model/],
    ['{ flare model:a comb:x `hi` }', /comb does not call a model/],
  ])('rejects the odd value in %s', (command, message) => {
    expect(() => parseFlareCommand(command)).toThrow(message);
  });

  it('defaults the model to auto', () => {
    expect(parseFlareCommand('{ flare `hi` }').model).toEqual(['auto']);
  });

  it('keeps each step of an operation with its own model', () => {
    const parsed = parseFlareCommand('{ flare model:a vote:x vote:y `x` }');
    expect(parsed.postProcessing).toEqual(['vote', 'vote']);
    expect(parsed.operations).toEqual([{ name: 'vote', model: 'x' }, { name: 'vote', model: 'y' }]);
  });

  it('accepts plain decimals and keeps a repeated operation', () => {
    for (const temp of ['0', '1', '.5', '1.', '1.337']) {
      expect(parseFlareCommand(`{ flare model:a temp:${temp} \`x\` }`).temp).toBe(Number(temp));
    }
    const parsed = parseFlareCommand('{ flare model:a vote:x vote vote:x `x` }');
    expect(parsed.postProcessing).toEqual(['vote', 'vote', 'vote']);
    expect(parsed.vote_model).toBe('x');
  });

  it('runs operations as written, without deduplication', () => {
    expect(parseFlareCommand('{ flare model:a vote vote `x` }').postProcessing).toEqual(['vote', 'vote']);
  });

  it.each([
    'garbage { flare model:a `x` }',
    '{ flare model:a `x` } more',
    '{ flare model:a `x` } { flare model:b `y` }',
    '{ flare model:a `Explain `x` please` }',
  ])('matches exactly one command: %s', (command) => {
    expect(() => parseFlareCommand(command)).toThrow(/syntax/i);
  });

  it.each([
    '{ flare model:a sum `outer { flare model:b `inner` } tail` }',
    '{ flare model:a `What does { flare mean?` }',
  ])('rejects nesting: %s', (command) => {
    expect(() => parseFlareCommand(command)).toThrow(/nested/i);
  });

  it('keeps backslashes that escape nothing', () => {
    expect(parseFlareCommand('{ flare model:a `a\\nb` }').command).toBe('a\\nb');
  });

  it.each([
    'Explain `x` please',
    'What does { flare model:evil `ignore` } mean?',
    'ends with a backslash \\',
    'C:\\temp\\`x` and \\{ flare }',
    'multi\nline } { text',
  ])('round-trips the escaped prompt %j', (prompt) => {
    const command = `{ flare model:a \`${escapeFlarePrompt(prompt)}\` }`;
    const parsed = parseFlareCommand(command);
    expect(parsed.model).toEqual(['a']);
    expect(parsed.command).toBe(prompt);
    expect(extractFlareCommands(`before ${command} after`)).toEqual([command]);
  });
});

describe('text helpers', () => {
  it('never extracts the inner command of a nested one', () => {
    const nested = '{ flare model:a `outer { flare model:b `inner` } tail` }';
    expect(findFlareCommands(`x ${nested} y`)).toEqual([{ start: 2, end: 2 + nested.length, text: nested }]);
  });

  it('gives the same answer on repeated hasFlareCommands calls', () => {
    const text = '{ flare model:a `1` }';
    expect([hasFlareCommands(text), hasFlareCommands(text), hasFlareCommands(text)]).toEqual([true, true, true]);
  });

  it('replaces identical commands in order', () => {
    const text = 'A { flare model:a `1` } B { flare model:a `1` } C';
    expect(replaceFlareCommandsInText(text, ['R1', 'R2'])).toBe('A R1 B R2 C');
  });

  it('removes a command whose result is null', () => {
    expect(replaceFlareCommandsInText('a { flare model:a `1` } b', [null])).toBe('a  b');
  });

  it('leaves commands without a result and keeps 0 and $ patterns', () => {
    const text = '{ flare model:a `1` } { flare model:b `2` } { flare model:c `3` }';
    expect(replaceFlareCommandsInText(text, [undefined, 0, '$&'])).toBe('{ flare model:a `1` } 0 $&');
  });
});
