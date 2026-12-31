/** Regressions from the 2.0 editor review: nothing is ignored, lost or hidden silently. */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { ReactFlowProvider, type NodeProps } from 'reactflow';
import type { ComponentType, ReactElement } from 'react';
import { useFlareWorkflowStore } from '../../store/flareWorkflowStore';
import { useRunLimits } from '../../store/runLimitsStore';
import { HandleContextMenuContext } from '../../contexts/HandleContextMenuContext';
import { OutputNode } from '../../components/nodes/OutputNode';
import { ModelQueryNode } from '../../components/nodes/ModelQueryNode';
import { TextInputNode } from '../../components/nodes/TextInputNode';
import { TemplateManager } from '../../components/TemplateManager';
import { ExecutionMonitor } from '../../components/ExecutionMonitor';
import { demoWorkflow } from '../../constants/demoWorkflow';
import { compileGraphToFlare } from '../../utils/graphToFlare';
import { connectNewNode, unconnectedNodes } from '../../utils/connections';
import { checkGraph } from '../../utils/sanitizeWorkflow';
import { estimateRun } from '../../utils/estimate';
import { runWorkflow } from '../../utils/runWorkflow';
import { fetchAvailableModels, FALLBACK_MODELS } from '../../services/modelService';
import { clearApiKey } from '../../engine/apiKey';
import type { FlareNode, NodeType } from '../../types/nodes';
import { mockHttp, chatAnswer, type Call } from './engine/mockHttp';

const state = () => useFlareWorkflowStore.getState();
const data = (id: string) => state().getNode(id)!.data as unknown as Record<string, unknown>;
const node = (id: string, type: NodeType, extra: Record<string, unknown> = {}): FlareNode =>
  ({ id, type, position: { x: 0, y: 0 }, data: extra }) as unknown as FlareNode;
const edge = (source: string, target: string, targetHandle = 'input') => ({
  id: `${source}--${target}`,
  source,
  sourceHandle: 'output',
  target,
  targetHandle,
});

const wrap = (ui: ReactElement) => (
  <ReactFlowProvider>
    <HandleContextMenuContext.Provider value={{ openHandleContextMenu: () => {} }}>{ui}</HandleContextMenuContext.Provider>
  </ReactFlowProvider>
);
function Live({ component: Component, id }: { component: ComponentType<NodeProps>; id: string }) {
  const found = useFlareWorkflowStore((s) => s.nodes.find((n) => n.id === id));
  return found ? <Component {...({ id, data: found.data, selected: false } as unknown as NodeProps)} /> : null;
}

beforeEach(() => {
  state().clear();
  clearApiKey();
  localStorage.clear();
  useRunLimits.getState().reset();
  state().loadWorkflow(demoWorkflow());
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('nodes that take no part in a run', () => {
  const loose = node('m3', 'modelQuery', { models: ['auto'] });

  it('are marked and warned about', () => {
    const { nodes, edges } = state();
    expect(unconnectedNodes(nodes, edges).size).toBe(0);
    expect([...unconnectedNodes([...nodes, loose], edges)]).toEqual(['m3']);
    expect(compileGraphToFlare([...nodes, loose], edges).warnings).toContain(
      '1 node is not connected and is not part of the run.'
    );
    state().addNode(loose);
    render(wrap(<Live component={ModelQueryNode} id="m3" />));
    expect(screen.getByText('Not connected: not part of the run')).toBeTruthy();
  });

  it('a new model joins the only prompt and operation', () => {
    const { nodes, edges } = state();
    const next = connectNewNode(loose, nodes, edges);
    expect(compileGraphToFlare(next.nodes, next.edges).flareCommand).toBe(
      '{ flare model:auto:fast,auto:large,auto temp:0.7 vote `Explain quantum computing in simple terms` }'
    );
    expect(next.edges.find((e) => e.source === 'm3')?.targetHandle).toBe('input-2');
    expect((next.nodes.find((n) => n.id === 'vote-1')!.data as { inputCount: number }).inputCount).toBe(3);
  });

  it('is left alone when there are two prompts to choose from', () => {
    const { nodes, edges } = state();
    const next = connectNewNode(loose, [...nodes, node('other', 'textInput', { text: 'y' })], edges);
    expect(next.edges).toEqual(edges);
  });

  it('the toolbar order builds a runnable workflow from an empty canvas', () => {
    let graph = { nodes: [] as FlareNode[], edges: [] as ReturnType<typeof edge>[] };
    for (const added of [
      node('p', 'textInput', { text: 'Why?' }),
      node('a', 'modelQuery', { models: ['auto'] }),
      node('b', 'modelQuery', { models: ['auto:fast'] }),
      node('v', 'postProcessing', { operation: 'vote' }),
      node('o', 'output', { content: null }),
    ]) {
      graph = connectNewNode(added, graph.nodes, graph.edges) as typeof graph;
    }
    expect(compileGraphToFlare(graph.nodes, graph.edges).flareCommand).toBe(
      '{ flare model:auto,auto:fast vote `Why?` }'
    );
    expect(unconnectedNodes(graph.nodes, graph.edges).size).toBe(0);
  });

  it('says how to connect when nothing is', () => {
    const nodes = [node('p', 'textInput', { text: 'x' }), node('a', 'modelQuery', { models: ['auto'] })];
    expect(compileGraphToFlare(nodes, []).errors[0]).toMatch(/drag from the dot/);
  });
});

describe('old workflows', () => {
  it('say that a nested command node was removed', () => {
    const nodes = [node('p', 'textInput', { text: 'x' }), node('n', 'flareCommand' as NodeType)];
    expect(checkGraph(nodes, []).notice).toMatch(/nested command node is no longer supported/);
    expect(checkGraph(nodes.slice(0, 1), []).notice).toBeUndefined();
  });

  it('say that a legacy model is sent as auto', () => {
    state().updateNode('model-1', { model: 'openai', models: ['openai'] });
    expect(compileGraphToFlare(state().nodes, state().edges).warnings).toContain(
      'openai is not a relay model: it is sent as auto.'
    );
    render(wrap(<Live component={ModelQueryNode} id="model-1" />));
    expect(screen.getByText('openai is not a relay model: it is sent as auto.')).toBeTruthy();
  });

  it('point at the Prompt for a temperature conflict, and show it there', () => {
    state().updateNode('input-1', { temperature: undefined });
    state().updateNode('model-1', { temperature: 0.3 } as never);
    state().updateNode('model-2', { temperature: 0.9 } as never);
    expect(compileGraphToFlare(state().nodes, state().edges).errors[0]).toMatch(
      /Set one temperature under Command options on the Prompt/
    );
    render(wrap(<Live component={TextInputNode} id="input-1" />));
    fireEvent.click(screen.getByRole('button', { name: /temperature conflict/ }));
    expect(screen.getByText(/different temperatures \(0.3, 0.9\)/)).toBeTruthy();
    fireEvent.change(screen.getByRole('slider'), { target: { value: '0.5' } });
    expect(compileGraphToFlare(state().nodes, state().edges).errors).toEqual([]);
  });
});

describe('editing', () => {
  it('deletes a selection as one undo step', () => {
    state().setNodes(state().nodes.map((n) => ({ ...n, selected: true })));
    expect(state().removeSelected()).toBe(true);
    expect([state().nodes.length, state().edges.length]).toEqual([0, 0]);
    state().undo();
    expect([state().nodes.length, state().edges.length]).toEqual([5, 5]);
  });

  it('marks an output as out of date once the command changes', async () => {
    const { client } = mockHttp(() => chatAnswer('1'));
    await runWorkflow({ httpClient: client });
    render(wrap(<Live component={OutputNode} id="output-1" />));
    expect(screen.queryByText(/Out of date/)).toBeNull();
    state().updateNode('input-1', { text: 'Something else' });
    await waitFor(() => expect(screen.getByText(/Out of date/)).toBeTruthy());
  });

  it('says that the output was copied', async () => {
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn(async () => {}) } });
    state().updateNode('output-1', { content: 'x' });
    render(wrap(<Live component={OutputNode} id="output-1" />));
    fireEvent.click(screen.getByRole('button', { name: /Copy/ }));
    await waitFor(() => expect(screen.getByRole('button', { name: /Copied/ })).toBeTruthy());
  });

  it('offers a download for an image, and no text formats', () => {
    state().updateNode('output-1', { imageUrl: 'blob:one' });
    render(wrap(<Live component={OutputNode} id="output-1" />));
    expect(screen.getByRole('link', { name: /Download/ }).getAttribute('download')).toMatch(/^flare-image-1\./);
    expect(screen.queryByRole('button', { name: 'JSON' })).toBeNull();
  });

  it('refuses a template without a workflow in words', async () => {
    localStorage.setItem('flare_templates', JSON.stringify([{ id: 't', name: 'Broken', savedAt: '' }]));
    render(<TemplateManager />);
    fireEvent.click(screen.getByRole('button', { name: /Examples/ }));
    fireEvent.click(screen.getByRole('tab', { name: 'My templates' }));
    fireEvent.click(screen.getByRole('button', { name: 'Load' }));
    expect(screen.getByRole('alert').textContent).toContain('the saved entry holds no workflow');
  });
});

describe('a run', () => {
  it('shows that a rate-limited call is waiting, and until when', async () => {
    vi.useFakeTimers();
    let refused = false;
    const { client } = mockHttp((call) => {
      if (call.body!.model === 'auto:large' && !refused) {
        refused = true;
        return { status: 429, headers: { 'retry-after': '20' }, data: { error: { code: 'rate_limited' } } };
      }
      return chatAnswer('1');
    });
    const done = runWorkflow({ httpClient: client });
    await vi.advanceTimersByTimeAsync(10);
    expect(state().runProgress?.waiting).toMatchObject([{ model: 'auto:large', status: 429 }]);
    render(<ExecutionMonitor />);
    expect(screen.getByText(/Rate limited: retrying auto:large in \d+ s/)).toBeTruthy();
    await vi.advanceTimersByTimeAsync(60_000);
    await expect(done).resolves.toBeNull();
    expect(state().runProgress?.waiting).toBeUndefined();
  });

  it('has no execution panel when it could not start', async () => {
    state().clear();
    await runWorkflow();
    const { container } = render(<ExecutionMonitor />);
    expect(container.textContent).toBe('');
  });

  it('makes as many images as asked, each with its own seed', async () => {
    vi.useFakeTimers();
    let made = 0;
    URL.createObjectURL = vi.fn(() => `blob:image-${++made}`);
    URL.revokeObjectURL = vi.fn();
    const media = { data: [{ id: 'img', modality: 'image', endpoints: ['/v1/image'], params: { prompt: {}, seed: {} } }] };
    const { client, calls } = mockHttp((call: Call) => {
      if (call.url.endsWith('/v1/media/models')) return { status: 200, data: media };
      if (call.url.endsWith('/v1/image')) return { status: 202, data: { id: 'mj', poll_url: '/v1/media/jobs/mj' } };
      if (call.url.endsWith('/v1/media/jobs/mj')) {
        return { status: 200, data: { id: 'mj', status: 'succeeded', artifacts: [{ id: 'art' }] } };
      }
      return { status: 200, data: new Blob(['x']) };
    });
    state().loadWorkflow({
      version: '1.0.0',
      nodes: [node('i', 'imageGeneration', { model: 'img', prompt: 'a', count: 3 }), node('o', 'output', { content: null })],
      edges: [edge('i', 'o')],
    });
    expect(estimateRun(state().nodes, state().edges)?.images).toBe(3);
    const done = runWorkflow({ httpClient: client });
    await vi.runAllTimersAsync();
    await expect(done).resolves.toBeNull();
    const seeds = calls.filter((c) => c.url.endsWith('/v1/image')).map((c) => c.body!.seed);
    expect(seeds.sort()).toEqual([0, 1, 2]);
    expect(data('o').imageUrls).toHaveLength(3);
  });
});

describe('the model list', () => {
  it('is fetched once for all selectors, and a failure is told apart', async () => {
    const listed = { data: [{ id: 'auto', owned_by: 'relay' }] };
    const fetch = vi.fn(async () => new Response('{}', { status: 500 }));
    vi.stubGlobal('fetch', fetch);
    const [first, second] = await Promise.all([fetchAvailableModels(), fetchAvailableModels()]);
    expect(first).toBe(FALLBACK_MODELS);
    expect(second).toBe(FALLBACK_MODELS);
    const attempts = fetch.mock.calls.length;
    fetch.mockImplementation(async () => new Response(JSON.stringify(listed), { status: 200 }));
    const loaded = await Promise.all([fetchAvailableModels(), fetchAvailableModels(), fetchAvailableModels()]);
    expect(loaded[0].map((m) => m.id)).toEqual(['auto']);
    expect(fetch.mock.calls.length).toBe(attempts + 1);
  });
});
