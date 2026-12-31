/**
 * The Run button: one run at a time, cancellable, ending in completed or error.
 */
import { useFlareWorkflowStore } from '../store/flareWorkflowStore';
import { beginRun, endRun } from './runController';
import { applySyntaxDraft } from './applySyntaxDraft';
import { executeWorkflow, type ExecuteOptions } from './workflowExecutor';

const BUSY = new Set(['queued', 'loading', 'running']);

/** Returns the error message to show, or null. */
export async function runWorkflow(options: Omit<ExecuteOptions, 'signal'> = {}): Promise<string | null> {
  const controller = beginRun();
  if (!controller) return null;
  const { signal } = controller;

  const draftError = applySyntaxDraft();
  if (draftError) {
    endRun(controller);
    return `Not run: the FLARE command in the Syntax pane has an error. ${draftError}\nFix it or press Revert.`;
  }

  signal.addEventListener('abort', () => {
    const state = useFlareWorkflowStore.getState();
    state.nodes
      .filter((n) => BUSY.has(n.data.status ?? ''))
      .forEach((n) => state.setNodeStatus(n.id, 'idle'));
    state.setExecutionState('idle');
    state.setRunReport({ progress: null, summary: null });
  });

  const { nodes, edges, resetExecution, setExecutionState } = useFlareWorkflowStore.getState();
  resetExecution();
  setExecutionState('running');
  let failure: string | null = null;
  try {
    await executeWorkflow(nodes, edges, { ...options, signal });
  } catch (error: unknown) {
    failure = error instanceof Error ? error.message : String(error);
  }
  if (!endRun(controller)) return null;
  setExecutionState(failure ? 'error' : 'completed');
  return failure;
}
