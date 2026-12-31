/**
 * The results of the last run, so that a reload does not lose them. Kept apart
 * from the workflow: files and links never carry results.
 */
import type { FlareNode, OutputNodeData } from '../types/nodes';
import type { FlareEdge } from '../types/edges';
import type { WorkflowData } from './workflowPersistence';
import { stripRuntimeState } from './sanitizeWorkflow';

const KEY = 'flare-last-results';
const KEPT = ['content', 'warning', 'details', 'ranCommand'] as const;

/** What makes two graphs the same workflow. */
export const definition = (nodes: FlareNode[], edges: FlareEdge[]) =>
  JSON.stringify([stripRuntimeState(nodes), edges.map((e) => [e.source, e.target, e.targetHandle ?? null])]);

export function saveResults(nodes: FlareNode[], edges: FlareEdge[]): void {
  const results = Object.fromEntries(
    nodes
      .filter((n) => n.type === 'output' && (n.data as OutputNodeData).content)
      .map((n) => {
        const data = n.data as unknown as Record<string, unknown>;
        return [n.id, Object.fromEntries(KEPT.map((key) => [key, data[key]]))];
      })
  );
  try {
    if (Object.keys(results).length === 0) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, JSON.stringify({ definition: definition(nodes, edges), results }));
  } catch {
    // No room, or no storage: the results last for this visit.
  }
}

/** The workflow with the results it last had, if it is still the same workflow. */
export function restoreResults(data: WorkflowData): WorkflowData {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as {
      definition: string;
      results: Record<string, Partial<OutputNodeData>>;
    } | null;
    if (!saved || saved.definition !== definition(data.nodes, data.edges)) return data;
    return {
      ...data,
      nodes: data.nodes.map((n) =>
        saved.results[n.id] ? { ...n, data: { ...n.data, ...saved.results[n.id] } } : n
      ),
    };
  } catch {
    return data;
  }
}
