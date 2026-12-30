import { describe, it, expect } from 'vitest';
import { compileGraphToFlare } from '../../../utils/graphToFlare';
import { parseFlareToGraph, mergeParsedGraph } from '../../../utils/flareToGraph';
import type { FlareNode } from '../../../types/nodes';
import type { FlareEdge } from '../../../types/edges';

describe('graph and text round trip', () => {
  it.each([
    '{ flare model:auto `Explain AI` }',
    '{ flare model:auto,auto:fast temp:0.75 vote:auto:large sum `Explain AI` }',
    '{ flare model:auto temp:0 comb `a \\`quoted\\` word and \\{ flare braces }` }',
    '{ flare model:auto `one` }\n\n{ flare model:auto:fast `two` }',
  ])('is stable for %s', (text) => {
    const first = parseFlareToGraph(text);
    expect(first.error).toBeUndefined();
    const once = compileGraphToFlare(first.nodes, first.edges);
    const again = parseFlareToGraph(once.flareCommand!);
    const twice = compileGraphToFlare(again.nodes, again.edges);

    expect(twice.flareCommand).toBe(once.flareCommand);
    expect(twice.workflows.map((w) => w.command)).toEqual(once.workflows.map((w) => w.command));
  });

  it.each(['{ flare model:auto bogus `x` }', 'hello', '{ flare model:auto `x` } trailing', '{ flare model:auto `x'])(
    'rejects %s',
    (text) => {
      const result = parseFlareToGraph(text);
      expect(result.success).toBe(false);
      expect(result.error).toBeTruthy();
    }
  );

  it('keeps image workflows when text is applied', () => {
    const current: { nodes: FlareNode[]; edges: FlareEdge[] } = {
      nodes: [
        { id: 'in', type: 'textInput', position: { x: 0, y: 0 }, data: { text: 'a cat' } },
        { id: 'img', type: 'imageGeneration', position: { x: 1, y: 0 }, data: { model: 'auto' } },
      ],
      edges: [{ id: 'e', source: 'in', target: 'img' }],
    };
    const merged = mergeParsedGraph(current, parseFlareToGraph('{ flare model:auto `x` }'));
    expect(merged.nodes.map((n) => n.id)).toEqual(expect.arrayContaining(['in', 'img']));
    expect(merged.edges.map((e) => e.id)).toContain('e');
  });
});
