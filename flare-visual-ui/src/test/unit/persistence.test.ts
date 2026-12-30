import { describe, it, expect, beforeEach } from 'vitest';
import {
  exportWorkflow,
  importWorkflow,
  encodeWorkflowToURL,
  decodeWorkflowFromURL,
} from '../../utils/workflowPersistence';
import { demoWorkflow } from '../../constants/demoWorkflow';
import { useFlareWorkflowStore } from '../../store/flareWorkflowStore';

const file = (nodes: unknown[], edges: unknown[] = []) => JSON.stringify({ version: '1.0.0', nodes, edges });

describe('workflow persistence', () => {
  it('leaves run results out of files and links', () => {
    const { nodes, edges } = demoWorkflow();
    Object.assign(nodes[4].data, { content: 'secret answer', status: 'completed' });
    Object.assign(nodes[1].data, { result: 'secret answer', error: 'x' });

    const link = decodeWorkflowFromURL(encodeWorkflowToURL(nodes, edges))!;
    for (const text of [exportWorkflow(nodes, edges), JSON.stringify(link)]) {
      expect(text).not.toContain('secret answer');
      expect(text).not.toContain('completed');
    }
    expect(link.nodes).toEqual(demoWorkflow().nodes);
  });

  it.each([
    [[null]],
    [[{ id: 'a', type: 'nope', position: { x: 0, y: 0 }, data: {} }]],
    [[{ id: 'a', type: 'textInput', data: { text: '' } }]],
    [[{ id: 'a', type: 'textInput', position: { x: 0, y: 0 }, data: { text: 5 } }]],
    [[{ id: 'a', type: 'modelQuery', position: { x: 0, y: 0 }, data: { models: 'auto' } }]],
  ])('rejects malformed nodes %j', (nodes) => {
    expect(() => importWorkflow(file(nodes))).toThrow(/Failed to import/);
  });

  it('rejects an edge to a missing node', () => {
    expect(() => importWorkflow(file([], [{ id: 'e', source: 'a', target: 'b' }]))).toThrow(/missing node/);
  });

  it('drops run results that a crafted file or link carries', () => {
    const injected = { imageUrl: 'https://tracker.example/p.png', status: 'completed', result: 'fake', error: 'fake' };
    const nodes = [
      { id: 'i', type: 'imageGeneration', position: { x: 0, y: 0 }, data: { prompt: 'cat', ...injected } },
      { id: 'o', type: 'output', position: { x: 0, y: 0 }, data: { content: 'fake', ...injected } },
    ];
    const hash = `#workflow=${btoa(encodeURIComponent(file(nodes)))}`;

    for (const data of [importWorkflow(file(nodes)), decodeWorkflowFromURL(hash)!]) {
      expect(data.nodes.map((n) => n.data)).toEqual([{ prompt: 'cat' }, { content: null }]);
    }
  });

  it('drops nested workflow nodes of older files', () => {
    const data = importWorkflow(
      file(
        [{ id: 'n', type: 'flareCommand' }, { id: 'o', type: 'output', position: { x: 0, y: 0 }, data: {} }],
        [{ id: 'e', source: 'n', target: 'o' }]
      )
    );
    expect(data.nodes.map((n) => n.id)).toEqual(['o']);
    expect(data.edges).toEqual([]);
  });
});

describe('undo', () => {
  const state = () => useFlareWorkflowStore.getState();
  beforeEach(() => {
    state().clear();
    state().loadWorkflow(demoWorkflow());
  });

  it('treats a burst of typing as one step and ignores run results', () => {
    state().updateNode('input-1', { text: 'a' });
    state().updateNode('input-1', { text: 'ab' });
    state().updateNode('output-1', { content: 'answer' });
    expect(state().history.past).toHaveLength(1);
    state().undo();
    expect(state().getNode('input-1')!.data).toMatchObject({ text: 'Explain quantum computing in simple terms' });
  });

  it('caps the history', () => {
    for (let i = 0; i < 80; i++) state().recordHistory();
    expect(state().history.past).toHaveLength(50);
  });
});
