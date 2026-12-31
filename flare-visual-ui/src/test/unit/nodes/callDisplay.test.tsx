import { render, screen } from '@testing-library/react';
import { describe, it, expect, beforeEach } from 'vitest';
import { CallEstimate } from '../../../components/CallEstimate';
import { ExecutionMonitor } from '../../../components/ExecutionMonitor';
import { useFlareWorkflowStore } from '../../../store/flareWorkflowStore';
import { callCeiling, estimateRun } from '../../../utils/estimate';
import { parseFlareToGraph } from '../../../utils/flareToGraph';

const estimateOf = (command: string) => {
  const { nodes, edges } = parseFlareToGraph(command, 'f');
  return estimateRun(nodes, edges)!;
};

describe('how calls and unused models are shown', () => {
  beforeEach(() => useFlareWorkflowStore.getState().clear());

  it('says how many calls retries can add', () => {
    expect(callCeiling(estimateOf('{ flare model:a `Q` }'), 20)).toBe(6);
    expect(callCeiling(estimateOf('{ flare model:a,b vote `Q` }'), 20)).toBe(20);
    render(<CallEstimate estimate={estimateOf('{ flare model:a `Q` }')} maxCalls={20} />);
    expect(screen.getByLabelText('Estimated calls').textContent).toBe('1 call, max 6');
  });

  it('does not call a model completed when it was never asked', () => {
    const { nodes, edges } = parseFlareToGraph('{ flare first:q,r model:a `Q` }', 'f');
    useFlareWorkflowStore.getState().loadWorkflow({ version: '1.0.0', nodes, edges });
    const state = useFlareWorkflowStore.getState();
    state.updateNode('f-0-model-0', { report: [{ model: 'a', ok: false, notNeeded: true }] });
    state.setNodeStatus('f-0-model-0', 'completed');
    render(<ExecutionMonitor />);
    expect(screen.getByText('not needed')).toBeTruthy();
    expect(screen.queryByText('completed')).toBeNull();
  });
});
