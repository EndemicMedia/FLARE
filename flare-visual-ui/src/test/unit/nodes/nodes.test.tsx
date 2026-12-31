/** The controls of the nodes change the command. */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { ReactFlowProvider, type NodeProps } from 'reactflow';
import type { ReactElement, ComponentType } from 'react';
import { TextInputNode } from '../../../components/nodes/TextInputNode';
import { PostProcessingNode } from '../../../components/nodes/PostProcessingNode';
import { OutputNode } from '../../../components/nodes/OutputNode';
import { SingleModelSelector } from '../../../components/nodes/SingleModelSelector';
import { HandleContextMenuContext } from '../../../contexts/HandleContextMenuContext';
import { useFlareWorkflowStore } from '../../../store/flareWorkflowStore';
import { parseFlareToGraph } from '../../../utils/flareToGraph';
import { compileGraphToFlare } from '../../../utils/graphToFlare';
import type { RunDetails } from '../../../types/run';

const state = () => useFlareWorkflowStore.getState();
const command = () => compileGraphToFlare(state().nodes, state().edges).flareCommand;

const wrap = (ui: ReactElement) => (
  <ReactFlowProvider>
    <HandleContextMenuContext.Provider value={{ openHandleContextMenu: () => {} }}>{ui}</HandleContextMenuContext.Provider>
  </ReactFlowProvider>
);

/** A node component that follows the store, as React Flow would drive it. */
function Live({ component: Component, id }: { component: ComponentType<NodeProps>; id: string }) {
  const node = useFlareWorkflowStore((s) => s.nodes.find((n) => n.id === id));
  return node ? <Component {...({ id, data: node.data, selected: false } as unknown as NodeProps)} /> : null;
}

beforeEach(() => {
  state().clear();
  const { nodes, edges } = parseFlareToGraph('{ flare model:a,b vote `Q` }', 'n');
  state().loadWorkflow({ version: '1.0.0', nodes, edges });
});
afterEach(cleanup);

describe('command settings on the prompt node', () => {
  it('sets temperature, max tokens, system prompt and strict', () => {
    render(wrap(<Live component={TextInputNode} id="n-0-input" />));
    fireEvent.click(screen.getByRole('button', { name: /Command options/ }));
    fireEvent.change(screen.getByRole('slider'), { target: { value: '0.3' } });
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '500' } });
    fireEvent.change(screen.getByLabelText('System prompt'), { target: { value: 'Be brief.' } });
    fireEvent.click(screen.getByRole('checkbox', { name: /^Strict/ }));
    expect(command()).toBe('{ flare model:a,b temp:0.3 max:500 system:`Be brief.` strict vote `Q` }');

    fireEvent.click(screen.getByRole('button', { name: 'Use the default' }));
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('System prompt'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('checkbox', { name: /^Strict/ }));
    expect(command()).toBe('{ flare model:a,b vote `Q` }');
  });

  it('shows what is set while folded', () => {
    state().updateNode('n-0-input', { maxTokens: 9, strict: true });
    render(wrap(<Live component={TextInputNode} id="n-0-input" />));
    const toggle = screen.getByRole('button', { name: /Command options/ });
    expect(toggle.textContent).toContain('max 9');
    expect(toggle.textContent).toContain('strict');
  });
});

describe('a model per operation', () => {
  it('takes a typed model id and goes back to the default', async () => {
    render(wrap(<Live component={PostProcessingNode} id="n-0-post-0" />));
    fireEvent.click(screen.getByRole('button', { name: /First model that answered/ }));
    const search = screen.getByLabelText('Search or type a model id');
    fireEvent.change(search, { target: { value: 'my/judge:v2' } });
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(command()).toBe('{ flare model:a,b vote:my/judge:v2 `Q` }');

    fireEvent.click(screen.getByRole('button', { name: /my\/judge:v2/ }));
    fireEvent.click(screen.getByRole('option', { name: 'First model that answered' }));
    await waitFor(() => expect(command()).toBe('{ flare model:a,b vote `Q` }'));
  });

  it('offers none for operations that call no model, and does not write a left-over one', () => {
    state().updateNode('n-0-post-0', { model: 'x' });
    render(wrap(<Live component={PostProcessingNode} id="n-0-post-0" />));
    fireEvent.click(screen.getByRole('button', { name: /Combine/ }));
    expect(screen.queryByText('Model for this step')).toBeNull();
    expect(command()).toBe('{ flare model:a,b comb `Q` }');
  });
});

describe('typed model ids', () => {
  it('are not offered when they cannot be written in a command', () => {
    render(<SingleModelSelector selectedModel={null} onModelChange={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /Select a model/ }));
    fireEvent.change(screen.getByLabelText('Search or type a model id'), { target: { value: 'two words' } });
    expect(screen.queryByText(/Use "/)).toBeNull();
  });
});

describe('output node', () => {
  const details: RunDetails = {
    status: 'degraded',
    calls: 3,
    tokens: 42,
    promptTokens: 30,
    completionTokens: 12,
    durationMs: 1500,
    models: [
      { model: 'a', ok: true, answeredBy: 'served', text: '**x**', tokens: 20, durationMs: 900, winner: true },
      { model: 'b', ok: false, error: 'gone' },
    ],
    steps: [{ operation: 'vote', outcome: 'applied', model: 'a', chosen: 1, chosenModel: 'a' }],
    notes: [{ severity: 'warning', message: 'Model b failed: gone' }],
  };

  it('renders markdown, the status and the details of the run', () => {
    state().updateNode('n-0-output', { content: '# Answer', details });
    const { container } = render(wrap(<Live component={OutputNode} id="n-0-output" />));
    expect(container.querySelector('.output-markdown h1')?.textContent).toBe('Answer');
    expect(screen.getAllByText('Degraded').length).toBeGreaterThan(0);
    expect(container.textContent).toContain('3 calls · 42 tokens · 1.5 s');
    expect(container.textContent).toContain('answered by served · 20 tokens · 900 ms');
    expect(screen.getByText('Vote winner')).toBeTruthy();
    expect(container.textContent).toContain('Chose answer 1 (a), returned unchanged.');
    expect(container.textContent).toContain('Model b failed: gone');
  });
});
