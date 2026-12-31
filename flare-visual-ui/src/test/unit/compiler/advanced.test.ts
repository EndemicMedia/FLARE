import { describe, it, expect } from 'vitest';
import { parseFlareToGraph } from '../../../utils/flareToGraph';
import { compileGraphToFlare } from '../../../utils/graphToFlare';
import { readReferences, writeReferences } from '../../../utils/references';

const roundTrip = (command: string) => {
  const graph = parseFlareToGraph(command);
  expect(graph.success).toBe(true);
  return compileGraphToFlare(graph.nodes, graph.edges);
};

describe('commands beyond a single question', () => {
  it.each([
    '{ flare model:a,b,c majority `Q` }',
    '{ flare first:a,b model:c,d vote `Q` }',
    '{ flare first:a check:j model:c `Q` }',
    '{ flare let:x model:a `one` }\n\n{ flare model:b system:`as {$x}` `use {$x}, not \\{$x}` }',
  ])('draws %s and compiles it back', (command) => {
    expect(roundTrip(command).flareCommand).toBe(command);
  });

  it('knows which command waits for which', () => {
    const { workflows } = roundTrip('{ flare model:a `use {$x}` }\n\n{ flare let:x model:a `one` }');
    expect(workflows.map((w) => w.needs)).toEqual([[1], []]);
  });

  it('says that nothing has the name, or that two results need each other', () => {
    expect(roundTrip('{ flare model:a `use {$gone}` }').errors.join()).toContain('No command in this text is named gone');
    const cycle = roundTrip('{ flare let:a model:a `{$b}` }\n\n{ flare let:b model:a `{$a}` }');
    expect(cycle.success).toBe(false);
    expect(cycle.errors.join()).toContain('depends on its own result');
  });

  it('keeps an escaped reference literal', () => {
    expect(readReferences('a \\{$x} b {$y}', 'prompt')).toEqual({
      text: 'a {$x} b {$y}',
      refs: [{ name: 'y', in: 'prompt', start: 9, end: 13 }],
    });
    expect(writeReferences('a {$x}', [])).toBe('a \\{$x}');
    expect(roundTrip('{ flare model:a `write \\{$a}` }').flareCommand).toContain('\\{$a}');
  });
});
