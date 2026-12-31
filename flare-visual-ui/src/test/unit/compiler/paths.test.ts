import { describe, it, expect } from 'vitest';
import { compileGraphToFlare } from '../../../utils/graphToFlare';
import { parseFlareToGraph } from '../../../utils/flareToGraph';
import { validateConnection } from '../../../utils/connectionValidator';
import { checkGraph } from '../../../utils/sanitizeWorkflow';
import { GALLERY } from '../../../constants/gallery';
import type { FlareNode } from '../../../types/nodes';
import type { FlareEdge } from '../../../types/edges';

const n = (id: string, type: string, data: Record<string, unknown> = {}) =>
  ({ id, type, position: { x: 0, y: 0 }, data }) as unknown as FlareNode;
const input = (id = 'in', text = 'Q') => n(id, 'textInput', { text });
const model = (id: string, name = id, temperature?: number) =>
  n(id, 'modelQuery', { models: [name], ...(temperature === undefined ? {} : { temperature }) });
const post = (id: string, operation: string) => n(id, 'postProcessing', { operation });
const out = (id = 'out') => n(id, 'output', { displayMode: 'text', content: null });
const parameter = (id: string, value: number) => n(id, 'parameter', { paramType: 'temperature', value, min: 0, max: 2 });
const wires = (...pairs: string[]): FlareEdge[] =>
  pairs.map((p, i) => {
    const [source, target] = p.split('>');
    return { id: `${p}-${i}`, source, target, targetHandle: 'input' };
  });
const refused = (nodes: FlareNode[], edges: FlareEdge[], message: RegExp) => {
  const result = compileGraphToFlare(nodes, edges);
  expect(result.success).toBe(false);
  expect(result.flareCommand).toBeUndefined();
  expect(result.errors.join('\n')).toMatch(message);
};

describe('graphs a flat command cannot express', () => {
  it('refuses model chaining', () => {
    refused([input(), model('a'), model('b'), out()], wires('in>a', 'a>b', 'b>out'), /Chaining is not supported/);
  });

  it('refuses a model reading a post-processing result', () => {
    refused(
      [input(), model('a'), post('p', 'exp'), model('b'), out()],
      wires('in>a', 'a>p', 'p>b', 'b>out'),
      /Chaining is not supported/
    );
  });

  it('refuses merged branches', () => {
    refused(
      [input(), model('a'), model('b'), post('p', 'exp'), post('q', 'sum'), out()],
      wires('in>a', 'in>b', 'a>p', 'p>q', 'b>q', 'q>out'),
      /branches cannot be merged/
    );
  });

  it('refuses two prompts on one path', () => {
    refused(
      [input('i1'), input('i2'), model('a'), model('b'), post('p', 'comb'), out()],
      wires('i1>a', 'i2>b', 'a>p', 'b>p', 'p>out'),
      /one prompt/
    );
  });

  it('runs a repeated operation as often as it is drawn', () => {
    const result = compileGraphToFlare(
      [input(), model('a'), post('p', 'exp'), post('q', 'exp'), out()],
      wires('in>a', 'a>p', 'p>q', 'q>out')
    );
    expect(result.flareCommand).toBe('{ flare model:a exp exp `Q` }');
    expect(result.workflows[0].postSteps).toEqual([0, 1]);
  });

  it('rejects the wires for them', () => {
    const nodes = [model('a'), model('b'), post('p', 'exp'), post('q', 'sum'), out()];
    const check = (source: string, target: string, edges: FlareEdge[] = []) =>
      validateConnection({ source, target, sourceHandle: 'output', targetHandle: 'input-1' }, nodes, edges);
    expect(check('a', 'b').message).toMatch(/cannot be chained/);
    expect(check('p', 'b').message).toMatch(/cannot be chained/);
    expect(check('b', 'q', wires('p>q')).message).toMatch(/cannot be merged/);
    expect(check('p', 'q', wires('a>q')).message).toMatch(/cannot be merged/);
    expect(check('a', 'p').isValid).toBe(true);
  });
});

describe('each end of the graph runs its own path', () => {
  it('gives two outputs their own commands', () => {
    const result = compileGraphToFlare(
      [input(), model('a'), model('b'), post('p', 'exp'), out('o1'), out('o2')],
      wires('in>a', 'in>b', 'a>p', 'p>o1', 'b>o2')
    );
    expect(result.workflows.map((w) => [w.outputIds, w.text])).toEqual([
      [['o1'], '{ flare model:a exp `Q` }'],
      [['o2'], '{ flare model:b `Q` }'],
    ]);
  });

  it('keeps a model that leads nowhere out of the output', () => {
    const result = compileGraphToFlare([input(), model('a'), model('b'), out()], wires('in>a', 'in>b', 'a>out'));
    expect(result.workflows.map((w) => w.models)).toEqual([['a'], ['b']]);
    expect(result.workflows[1].outputIds).toEqual([]);
  });

  it('keeps duplicate models, also through text', () => {
    const graph = parseFlareToGraph('{ flare model:auto,auto vote `x` }');
    expect(compileGraphToFlare(graph.nodes, graph.edges).flareCommand).toBe('{ flare model:auto,auto vote `x` }');
  });
});

describe('one temperature per command', () => {
  const two = (a?: number, b?: number) => [input(), model('a', 'a', a), model('b', 'b', b), out()];
  const both = wires('in>a', 'in>b', 'a>out', 'b>out');

  it('refuses differing model nodes and lets an unset one follow', () => {
    refused(two(0.7, 1), both, /one temperature/);
    expect(compileGraphToFlare(two(0.7), both).flareCommand).toBe('{ flare model:a,b temp:0.7 `Q` }');
  });

  it('lets a Temperature node decide and says so', () => {
    const result = compileGraphToFlare([...two(0.7, 0.7), parameter('t', 1.5)], [...both, ...wires('t>a')]);
    expect(result.flareCommand).toContain('temp:1.5');
    expect(result.warnings.join()).toMatch(/replaces the Model node setting \(0\.7\)/);
  });

  it('refuses two differing Temperature nodes', () => {
    refused([...two(), parameter('t', 1), parameter('u', 2)], [...both, ...wires('t>a', 'u>b')], /Temperature nodes differ/);
  });

  it('round-trips the number as written, and no temperature as none', () => {
    for (const text of ['{ flare model:auto temp:1.337 `x` }', '{ flare model:auto `temp:2` }']) {
      const graph = parseFlareToGraph(text);
      expect(compileGraphToFlare(graph.nodes, graph.edges).flareCommand).toBe(text);
    }
  });
});

describe('messages', () => {
  it('has nothing to complain about in an image workflow', () => {
    const result = compileGraphToFlare([n('img', 'imageGeneration', { prompt: 'cat' }), out()], wires('img>out'));
    expect(result.errors).toEqual([]);
    expect(result.success).toBe(true);
  });

  it('compiles every built-in template', () => {
    for (const entry of GALLERY) {
      const { nodes, edges } = entry.workflow();
      expect(compileGraphToFlare(nodes, edges).errors).toEqual([]);
    }
  });
});

describe('workflows saved by earlier versions', () => {
  const load = (nodes: FlareNode[], edges: FlareEdge[]) => {
    const graph = checkGraph(nodes, edges);
    return compileGraphToFlare(graph.nodes, graph.edges);
  };
  const both = wires('in>a', 'in>b', 'a>p', 'b>p', 'p>out');

  it('drops the old default temperature of 1 next to a different one', () => {
    const result = load([input(), model('a', 'a', 0.7), model('b', 'b', 1), post('p', 'vote'), out()], both);
    expect(result.errors).toEqual([]);
    expect(result.flareCommand).toContain('temp:0.7 ');
  });

  it('keeps a temperature of 1 that conflicts with nothing, and still refuses other differences', () => {
    const same = load([input(), model('a', 'a', 1), model('b', 'b', 1), post('p', 'vote'), out()], both);
    expect(same.flareCommand).toContain('temp:1 ');
    const differ = load([input(), model('a', 'a', 0.7), model('b', 'b', 0.9), post('p', 'vote'), out()], both);
    expect(differ.errors.join()).toMatch(/one temperature/);
  });

  it('runs an operation once when the Model Query setting and a node both name it', () => {
    const legacy = n('a', 'modelQuery', { models: ['a'], postProcessing: 'vote' });
    const result = compileGraphToFlare([input(), legacy, model('b'), post('p', 'vote'), out()], both);
    expect(result.errors).toEqual([]);
    expect(result.flareCommand?.match(/vote/g)).toHaveLength(1);
    expect(result.workflows[0].postNodeIds).toEqual(['p']);
    expect(result.workflows[0].postOperations).toEqual(['vote']);
  });
});
