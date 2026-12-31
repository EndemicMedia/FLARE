/**
 * The frontend's backend types against what the real core parser returns.
 */
import { describe, it, expect } from 'vitest';
import { parseFlareCommand } from '@flare/core';
import type { FlareParserOutput } from '../../types/backend';

describe('FlareParserOutput', () => {
  it('describes the parser output, including per-operation models', () => {
    const output: FlareParserOutput = parseFlareCommand(
      '{ flare model:auto,auto:fast temp:0.8 vote:auto:large sum `Explain renewable energy` }'
    ) as unknown as FlareParserOutput;

    expect(output).toEqual({
      model: ['auto', 'auto:fast'],
      temp: 0.8,
      postProcessing: ['vote', 'sum'],
      command: 'Explain renewable energy',
      vote_model: 'auto:large',
    });
  });

  it.each([
    '{ flare model:auto temp:3 `x` }',
    '{ flare model:auto bogus `x` }',
    '{ flare temp:9 `x` }',
  ])('has no output for the invalid command %s', (command) => {
    expect(() => parseFlareCommand(command)).toThrow();
  });
});
