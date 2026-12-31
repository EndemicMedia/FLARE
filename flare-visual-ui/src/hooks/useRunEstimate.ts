import { useMemo } from 'react';
import { useFlareWorkflowStore } from '../store/flareWorkflowStore';
import { useRunLimits } from '../store/runLimitsStore';
import { estimateRun } from '../utils/estimate';

/** What Run would do now, and whether the call limit forbids it. */
export function useRunEstimate() {
  const nodes = useFlareWorkflowStore((state) => state.nodes);
  const edges = useFlareWorkflowStore((state) => state.edges);
  const draft = useFlareWorkflowStore((state) => state.syntaxDraft);
  const maxCalls = useRunLimits((state) => state.maxCalls);
  const estimate = useMemo(() => estimateRun(nodes, edges, draft), [nodes, edges, draft]);
  return { estimate, maxCalls, over: estimate !== null && estimate.largest > maxCalls };
}
