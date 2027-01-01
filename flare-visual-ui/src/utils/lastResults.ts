/**
 * The results of the last run, so that a reload does not lose them. Kept apart
 * from the workflow: files and links never carry results.
 */
import type { FlareNode, NodeData } from '../types/nodes';
import type { FlareEdge } from '../types/edges';
import type { WorkflowData } from './workflowPersistence';
import { stripRuntimeState } from './sanitizeWorkflow';

const KEY = 'flare-last-results';
/** What is kept, and the field without which a node has no result. */
const KEPT: Record<string, { by: string; keys: string[] }> = {
  output: { by: 'content', keys: ['content', 'warning', 'details', 'ranCommand'] },
  modelQuery: { by: 'result', keys: ['result', 'report'] },
  postProcessing: { by: 'result', keys: ['result', 'report'] },
};

/** What makes two graphs the same workflow. */
export const definition = (nodes: FlareNode[], edges: FlareEdge[]) =>
  JSON.stringify([stripRuntimeState(nodes), edges.map((e) => [e.source, e.target, e.targetHandle ?? null])]);

function resultsOf(nodes: FlareNode[], types: string[]) {
  return Object.fromEntries(
    nodes.flatMap((n) => {
      const kept = types.includes(n.type ?? '') ? KEPT[n.type!] : undefined;
      const data = n.data as unknown as Record<string, unknown>;
      return kept && data[kept.by] ? [[n.id, Object.fromEntries(kept.keys.map((key) => [key, data[key]]))]] : [];
    })
  );
}

export function saveResults(nodes: FlareNode[], edges: FlareEdge[]): void {
  // With little room left, the final results matter more than the previews.
  for (const types of [Object.keys(KEPT), ['output']]) {
    const results = resultsOf(nodes, types);
    try {
      if (Object.keys(results).length === 0) localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, JSON.stringify({ definition: definition(nodes, edges), results }));
      return;
    } catch {
      // No room, or no storage: try less, else the results last for this visit.
    }
  }
  // What is stored is from an earlier run and must not come back as this one's.
  try {
    localStorage.removeItem(KEY);
  } catch {
    // No storage.
  }
}

/** The workflow with the results it last had, if it is still the same workflow. */
export function restoreResults(data: WorkflowData): WorkflowData {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as {
      definition: string;
      results: Record<string, Partial<NodeData>>;
    } | null;
    if (!saved || saved.definition !== definition(data.nodes, data.edges)) return data;
    return {
      ...data,
      nodes: data.nodes.map((n) =>
        saved.results[n.id] ? { ...n, data: { ...n.data, ...saved.results[n.id] } as NodeData } : n
      ),
    };
  } catch {
    return data;
  }
}
