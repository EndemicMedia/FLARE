/**
 * A node that grows (an answer, an image, opened options) must not end up under
 * the minimap or below the canvas: pan by as much as it takes, keeping the zoom.
 */
import { useEffect, useRef, type RefObject } from 'react';
import type { ReactFlowInstance } from 'reactflow';
import { useFlareWorkflowStore } from '../store/flareWorkflowStore';

const MARGIN = 8;
const MINIMAP = { width: 190, height: 130 };

export function useKeepVisible(flow: RefObject<ReactFlowInstance | null>): void {
  const nodes = useFlareWorkflowStore((state) => state.nodes);
  const heights = useRef(new Map<string, number>());

  useEffect(() => {
    const grown = nodes.filter((n) => (n.height ?? 0) > (heights.current.get(n.id) ?? Infinity) + MARGIN);
    nodes.forEach((n) => n.height && heights.current.set(n.id, n.height));
    const canvas = document.querySelector<HTMLElement>('.reactflow-canvas');
    const instance = flow.current;
    // A narrow canvas is framed on the result instead.
    if (grown.length === 0 || !instance || !canvas || canvas.clientWidth < 600) return;

    const { x, y, zoom } = instance.getViewport();
    const minimap = canvas.querySelector<HTMLElement>('.react-flow__minimap')?.offsetParent ? MINIMAP : null;
    let shift = 0;
    for (const node of grown) {
      const top = node.position.y * zoom + y;
      const bottom = top + node.height! * zoom;
      const right = (node.position.x + (node.width ?? 0)) * zoom + x;
      const underMinimap = minimap !== null && right > canvas.clientWidth - minimap.width;
      const limit = canvas.clientHeight - (underMinimap ? minimap.height : MARGIN);
      // Never so far that the top of the node leaves the canvas.
      shift = Math.max(shift, Math.min(bottom - limit, top - MARGIN));
    }
    if (shift > 0) instance.setViewport({ x, y: y - shift, zoom });
  }, [nodes, flow]);
}
