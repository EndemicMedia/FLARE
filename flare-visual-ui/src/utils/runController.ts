/**
 * AbortControllers of the running workflow. At most one run at a time.
 */
let run: AbortController | null = null;
const nodeRuns = new Map<string, AbortController>();

/** Null when a run is already going. */
export function beginRun(): AbortController | null {
  if (run) return null;
  run = new AbortController();
  return run;
}

/** True when `controller` was still the current run. */
export function endRun(controller: AbortController): boolean {
  if (run !== controller) return false;
  run = null;
  return true;
}

export function cancelRun(): void {
  const current = run;
  run = null;
  current?.abort();
}

/** A signal for one node's job: aborted with the run or with `cancelNode`. */
export function beginNodeRun(nodeId: string, parent?: AbortSignal): AbortSignal {
  const controller = new AbortController();
  if (parent?.aborted) controller.abort();
  parent?.addEventListener('abort', () => controller.abort(), { once: true });
  nodeRuns.set(nodeId, controller);
  return controller.signal;
}

export function cancelNode(nodeId: string): void {
  nodeRuns.get(nodeId)?.abort();
  nodeRuns.delete(nodeId);
}
