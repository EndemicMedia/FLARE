/** The 2.0 command settings, per-step models and repeated steps, graph to text and back. */
import { describe, it, expect, beforeEach } from 'vitest';
import { parseFlare } from '@flare/core';
import { compileGraphToFlare } from '../../../utils/graphToFlare';
import { parseFlareToGraph } from '../../../utils/flareToGraph';
import { checkGraph, stripRuntimeState } from '../../../utils/sanitizeWorkflow';
import { useFlareWorkflowStore } from '../../../store/flareWorkflowStore';
import type { FlareNode } from '../../../types/nodes';

const roundTrip = (text: string) => {
  const graph = parseFlareToGraph(text);
  expect(graph.error).toBeUndefined();
  return compileGraphToFlare(graph.nodes, graph.edges);
};
const spec = (text: string) => {
  const { model, temp, maxTokens, system, strict, operations, prompt } = parseFlare(text);
  return { model, temp, maxTokens, system, strict, operations, prompt };
};

describe('2.0 commands in the graph', () => {
  it.each([
    '{ flare model:auto:fast,auto:large max:600 system:`Answer in German.` vote:auto:thinking `Which sort?` }',
    '{ flare model:auto,auto,auto vote strict `Is 1001 prime?` }',
    '{ flare model:a,b temp:0 max:50 system:`Use \\`code\\`.` strict sum:x exp exp:y `Q {$x}` }'.replace('{$x}', '\\{$x}'),
    '{ flare model:a,b,c filter vote:a vote:b `Q` }',
    '{ flare model:org/model-1@local-mesh comb `multi\nline` }',
  ])('keeps everything in %s', (text) => {
    const compiled = roundTrip(text);
    expect(compiled.errors).toEqual([]);
    expect(spec(compiled.flareCommand!)).toEqual(spec(text));
  });

  it('writes `model:auto` for a command that names no model', () => {
    expect(roundTrip('{ flare `hi` }').flareCommand).toBe('{ flare model:auto `hi` }');
  });

  it('puts the settings on the prompt, not on the models', () => {
    const { nodes } = parseFlareToGraph('{ flare model:a,b temp:0.4 max:9 system:`S` strict `Q` }');
    expect(nodes.find((n) => n.type === 'textInput')!.data).toMatchObject({
      temperature: 0.4,
      maxTokens: 9,
      system: 'S',
      strict: true,
    });
    expect(nodes.filter((n) => n.type === 'modelQuery').some((n) => 'temperature' in n.data)).toBe(false);
  });

  it('says that a vote over one answer does nothing', () => {
    expect(roundTrip('{ flare model:a vote `Q` }').warnings).toContain(
      'Vote has only one answer to work on and will do nothing.'
    );
    expect(roundTrip('{ flare model:a,b comb sum `Q` }').warnings.join()).toMatch(/Summarize has only one/);
    expect(roundTrip('{ flare model:a,b vote exp `Q` }').warnings).toEqual([]);
  });

  it('refuses settings the language cannot express', () => {
    const graph = parseFlareToGraph('{ flare model:a `Q` }');
    const nodes = graph.nodes.map((n) =>
      n.type === 'textInput' ? ({ ...n, data: { ...n.data, maxTokens: 1.5 } } as FlareNode) : n
    );
    expect(compileGraphToFlare(nodes, graph.edges).errors.join()).toMatch(/max/);
  });

  it('keeps settings through save and load', () => {
    const graph = parseFlareToGraph('{ flare model:a temp:1.2 max:9 system:`S` strict vote:x `Q` }');
    const loaded = checkGraph(stripRuntimeState(graph.nodes), graph.edges);
    expect(compileGraphToFlare(loaded.nodes, loaded.edges).flareCommand).toBe(
      '{ flare model:a temp:1.2 max:9 system:`S` strict vote:x `Q` }'
    );
  });

  it.each([{ maxTokens: '9' }, { system: 3 }, { strict: 'yes' }])('rejects a file with %o', (bad) => {
    const node = { id: 'n', type: 'textInput', position: { x: 0, y: 0 }, data: { text: 'Q', ...bad } };
    expect(() => checkGraph([node], [])).toThrow(/invalid data/);
  });

  it('says where a typed command is wrong', () => {
    const result = parseFlareToGraph('{ flare model:a `one` }\n{ flare bogus `two` }');
    expect(result.success).toBe(false);
    expect(result.position).toMatchObject({ line: 2, column: 9 });
  });

  it('refuses text between commands', () => {
    expect(parseFlareToGraph('{ flare `a` } and { flare `b` }').success).toBe(false);
  });
});

describe('store actions for commands', () => {
  const state = () => useFlareWorkflowStore.getState();
  const command = () => compileGraphToFlare(state().nodes, state().edges).flareCommand;
  const load = (text: string) => {
    const { nodes, edges } = parseFlareToGraph(text, 's');
    state().loadWorkflow({ version: '1.0.0', nodes, edges });
  };
  beforeEach(() => state().clear());

  it('sets one temperature and drops those of old model nodes, as one undo step', () => {
    load('{ flare model:a,b `Q` }');
    state().updateNode('s-0-model-0', { temperature: 0.2 });
    state().updateNode('s-0-model-1', { temperature: 0.2 });
    expect(command()).toBe('{ flare model:a,b temp:0.2 `Q` }');

    state().setCommandTemperature('s-0-input', 1.5);
    expect(command()).toBe('{ flare model:a,b temp:1.5 `Q` }');
    expect(state().getNode('s-0-model-0')!.data).not.toHaveProperty('temperature');

    state().setCommandTemperature('s-0-input', undefined);
    expect(command()).toBe('{ flare model:a,b `Q` }');
  });

  it('asks a model again with the same connections', () => {
    load('{ flare model:a,b vote `Q` }');
    state().duplicateModelNode('s-0-model-0');
    expect(command()).toBe('{ flare model:a,b,a vote `Q` }');
    const handles = state().edges.filter((e) => e.target === 's-0-post-0').map((e) => e.targetHandle);
    expect(new Set(handles).size).toBe(3);
    state().undo();
    expect(command()).toBe('{ flare model:a,b vote `Q` }');
  });

  it('duplicates a model wired straight to an output', () => {
    load('{ flare model:a `Q` }');
    state().duplicateModelNode('s-0-model-0');
    expect(command()).toBe('{ flare model:a,a `Q` }');
  });
});
