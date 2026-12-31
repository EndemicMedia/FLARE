/** Says so on a node that no run would reach, instead of ignoring it silently. */
import { useFlareWorkflowStore } from '../../store/flareWorkflowStore';
import { unconnectedNodes } from '../../utils/connections';

export function NotConnected({ id }: { id: string }) {
  const loose = useFlareWorkflowStore((state) => unconnectedNodes(state.nodes, state.edges).has(id));
  return loose ? <div className="node-unconnected">Not connected: not part of the run</div> : null;
}
