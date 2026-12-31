import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  estimateCalls,
  findFlareCommands,
  parseFlare,
  parseFlareCommand,
  planFlareDocument,
  printFlare,
  replaceFlareCommandsInText,
  FlareParseError,
  type FlareSpec,
} from '../index.js';

interface Corpus {
  valid: { name: string; source: string; spec: FlareSpec; calls: number }[];
  invalid: { name: string; source: string; code: string }[];
  documents: { name: string; text: string; commands: string[] }[];
  /** For each command of the text, the code of the error that keeps it from running, or null. */
  plans: { name: string; text: string; errors: (string | null)[] }[];
}

const corpus: Corpus = JSON.parse(readFileSync(new URL('../../conformance/corpus.json', import.meta.url), 'utf8'));

const specOf = (source: string): FlareSpec => {
  const { type, start, end, promptSpan, params, ...spec } = parseFlare(source);
  return spec;
};

describe('conformance: valid commands', () => {
  it.each(corpus.valid)('$name', ({ source, spec, calls }) => {
    expect(specOf(source)).toEqual(spec);
    expect(estimateCalls(source).total).toBe(calls);
    expect(findFlareCommands(`before ${source} after`)).toHaveLength(1);
    expect(specOf(printFlare(spec))).toEqual(spec);
  });
});

describe('conformance: invalid commands', () => {
  it.each(corpus.invalid)('$name', ({ source, code }) => {
    let error: unknown;
    try {
      parseFlare(source);
    } catch (thrown) {
      error = thrown;
    }
    expect(error).toBeInstanceOf(FlareParseError);
    const { start, end, line, column, code: actual } = error as FlareParseError;
    expect(actual).toBe(code);
    expect(start).toBeGreaterThanOrEqual(0);
    // Except for nothing to parse, there is always something to underline.
    if (code !== 'empty_input') expect(end).toBeGreaterThan(start);
    expect(end).toBeLessThanOrEqual(source.length);
    expect(line).toBeGreaterThanOrEqual(1);
    expect(column).toBeGreaterThanOrEqual(1);
  });
});

describe('conformance: documents', () => {
  it.each(corpus.documents)('$name', ({ text, commands }) => {
    expect(findFlareCommands(text).map((m) => m.text)).toEqual(commands);
    for (const match of findFlareCommands(text)) expect(text.slice(match.start, match.end)).toBe(match.text);
  });
});

describe('conformance: document references', () => {
  it.each(corpus.plans)('$name', ({ text, errors }) => {
    expect(planFlareDocument(text).map((c) => (c.error as { code?: string })?.code ?? null)).toEqual(errors);
  });
});

describe('positions', () => {
  const source = '{ flare model:a,b\n  max:9 system:`s` vote:j `ask` }';

  it('locate the prompt and every parameter', () => {
    const ast = parseFlare(source);
    const slice = (span: { start: number; end: number }) => source.slice(span.start, span.end);
    expect(slice(ast)).toBe(source);
    expect(slice(ast.promptSpan)).toBe('ask');
    expect(ast.params.map(slice)).toEqual(['model:a,b', 'max:9', 'system:`s`', 'vote:j']);
    expect(ast.params.map((p) => slice(p.valueSpan!))).toEqual(['a,b', '9', '`s`', 'j']);
  });

  it('give the line and column of an error', () => {
    expect(() => parseFlare('{ flare model:a\n  bogus `x` }')).toThrowError(
      expect.objectContaining({ code: 'unknown_parameter', line: 2, column: 3, start: 18, end: 23 })
    );
  });

  it.each([
    ['{ flare `{ flare `', 9, 10],
    ['{ flare `a { flare `b` } c` }', 11, 12],
    ['{ flare ', 7, 8],
    ['{ flare `x`', 10, 11],
    ['{ flare `` }', 8, 10],
    ['{ flare `  ` }', 8, 12],
  ])('underline something in %j', (command, start, end) => {
    expect(() => parseFlare(command)).toThrowError(expect.objectContaining({ start, end }));
  });

  it("point at an operation's list of models", () => {
    const command = '{ flare model:a,b vote:x,y `q` }';
    try {
      parseFlare(command);
      expect.unreachable();
    } catch (error) {
      const { start, end } = error as FlareParseError;
      expect(command.slice(start, end)).toBe('vote:x,y');
    }
  });

  it('locate a reference in the unescaped, trimmed prompt', () => {
    const { prompt, refs } = parseFlare('{ flare `  \\{$a} then {$b}` }');
    expect(prompt).toBe('{$a} then {$b}');
    expect(refs!.map((r) => prompt.slice(r.start, r.end))).toEqual(['{$b}']);
  });
});

describe('printFlare', () => {
  it('writes only what is given', () => {
    expect(printFlare({ prompt: 'Hi' })).toBe('{ flare `Hi` }');
    expect(printFlare({ model: ['auto'], temp: 1e-7, prompt: ' Hi ' })).toBe(
      '{ flare model:auto temp:0.0000001 `Hi` }'
    );
  });

  it.each([
    'a ` b',
    'x { flare model:evil `y` } z',
    'ref {$name} and \\{$other}',
    'trailing backslash \\',
    '}{ \n```\ncode\n```',
  ])('cannot be broken out of by %j', (text) => {
    const command = printFlare({ model: ['a'], system: text, prompt: text });
    const spec = parseFlare(command);
    expect([spec.prompt, spec.system, spec.model]).toEqual([text.trim(), text.trim(), ['a']]);
    expect(parseFlareCommand(command).command).toBe(text.trim());
  });

  it.each([1.7976931348623157e-10, 5e-324, 1e-7, 2.5e-21, 0.1])('round-trips the temperature %d', (temp) => {
    expect(parseFlare(printFlare({ temp, prompt: 'x' })).temp).toBe(temp);
  });

  it.each([
    [{ prompt: ' ' }, 'empty_prompt'],
    [{ prompt: 'x', system: null as never }, 'unexpected_value'],
    [{ prompt: 'x', system: { a: 1 } as never }, 'unexpected_value'],
    [{ prompt: 'x', system: 7 as never }, 'unexpected_value'],
    [{ prompt: 'x', strict: 'false' as never }, 'unexpected_value'],
    [{ prompt: 'x', strict: 0 as never }, 'unexpected_value'],
    [{ prompt: 'x', strict: null as never }, 'unexpected_value'],
    [{ prompt: 'x', model: [] }, 'no_model'],
    [{ prompt: 'x', model: ['a b'] }, 'invalid_model'],
    [{ prompt: 'x', model: ['a` `b'] }, 'invalid_model'],
    [{ prompt: 'x', temp: NaN }, 'invalid_temperature'],
    [{ prompt: 'x', maxTokens: 1.5 }, 'invalid_max_tokens'],
    [{ prompt: 'x', system: ' ' }, 'empty_system'],
    [{ prompt: 'x', operations: [{ name: 'filter' as const, model: 'a' }] }, 'unexpected_value'],
    [{ prompt: 'x', operations: [{ name: 'nope' as never }] }, 'unknown_operation'],
  ])('refuses %j', (spec, code) => {
    expect(() => printFlare(spec)).toThrowError(expect.objectContaining({ code }));
  });
});

describe('scanning performance', () => {
  it('stays fast on many unfinished commands', () => {
    const text = '{ flare model:a '.repeat(20000);
    const started = Date.now();
    expect(findFlareCommands(text)).toEqual([]);
    expect(findFlareCommands(text + '`x` '.repeat(20000))).toBeDefined();
    expect(Date.now() - started).toBeLessThan(3000);
  });

  // Each opening once read to the end of the text: 96k characters took over a second.
  it.each([
    ['one unterminated string', '{ flare `' + '{ flare a\\` '.repeat(40000)],
    ['one string every opening reaches', '{ flare `' + '{ flare a\\` '.repeat(40000) + '`' + ' '.repeat(100000)],
    ['braces without a backtick', '{ flare '.repeat(40000) + '}'.repeat(40000)],
  ])('stays linear on %s', (_, text) => {
    const started = Date.now();
    findFlareCommands(text);
    expect(Date.now() - started).toBeLessThan(1500);
  });

  it('finds what follows an unterminated string', () => {
    const open = '{ flare a `b\\` ';
    expect(findFlareCommands(open.repeat(3) + '{ flare x').length).toBe(0);
    expect(findFlareCommands('{ flare } { flare `ok` } { flare `open').map((m) => m.text)).toEqual([
      '{ flare `ok` }',
    ]);
  });

  it('replaces many commands in one pass', () => {
    const text = '{ flare `x` } '.repeat(5000);
    expect(replaceFlareCommandsInText(text, Array(5000).fill('y'))).toBe('y '.repeat(5000));
  });
});
