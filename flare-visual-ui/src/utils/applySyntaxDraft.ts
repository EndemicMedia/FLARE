/**
 * Turn the Syntax pane's unapplied text into the graph. Used by the pane and by
 * Run, so that a run never executes something other than what is shown.
 */
import { useFlareWorkflowStore } from '../store/flareWorkflowStore';
import { compileGraphToFlare } from './graphToFlare';
import { parseFlareToGraph, mergeParsedGraph } from './flareToGraph';

/** Returns why the draft cannot be applied, or null. The draft stays in that case. */
export function applySyntaxDraft(): string | null {
  const { syntaxDraft: draft, nodes, edges, applyGraph, setSyntaxDraft } = useFlareWorkflowStore.getState();
  if (draft === null) return null;
  const compiled = nodes.length > 0 ? compileGraphToFlare(nodes, edges) : null;
  if (draft !== (compiled?.flareCommand ?? '')) {
    const result = parseFlareToGraph(draft, `syn${Date.now()}`);
    if (!result.success) {
      const at = result.position ? `Line ${result.position.line}, column ${result.position.column}: ` : '';
      return at + (result.error ?? 'Failed to parse FLARE command');
    }
    const merged = mergeParsedGraph({ nodes, edges }, result);
    applyGraph(merged.nodes, merged.edges);
  }
  setSyntaxDraft(null);
  return null;
}
