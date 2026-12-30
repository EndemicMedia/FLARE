/**
 * The Run button: one run at a time, cancellable, ending in completed or error.
 */
import { useFlareWorkflowStore } from '../store/flareWorkflowStore';
import { beginRun, endRun } from './runController';
import { executeWorkflow, type ExecuteOptions } from './workflowExecutor';

const BUSY = new Set(['loading', 'running']);

/** Returns the error message to show, or null. */
export async function runWorkflow(options: Omit<ExecuteOptions, 'signal'> = {}): Promise<string | null> {
  const controller = beginRun();
  if (!controller) return null;
  const { signal } = controller;

  signal.addEventListener('abort', () => {
    const state = useFlareWorkflowStore.getState();
    state.nodes
      .filter((n) => BUSY.has(n.data.status ?? ''))
      .forEach((n) => state.setNodeStatus(n.id, 'idle'));
    state.setExecutionState('idle');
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
