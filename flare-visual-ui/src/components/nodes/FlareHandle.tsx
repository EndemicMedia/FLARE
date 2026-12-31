/**
 * A node's connection dot. Dragging connects; right-click, Enter or Space open
 * the list of places it can connect to.
 */
import type { CSSProperties } from 'react';
import { Handle, Position } from 'reactflow';
import { useHandleContextMenu } from '../../contexts/HandleContextMenuContext';

interface FlareHandleProps {
  nodeId: string;
  id: string;
  type: 'source' | 'target';
  label: string;
  style?: CSSProperties;
}

export function FlareHandle({ nodeId, id, type, label, style }: FlareHandleProps) {
  const { openHandleContextMenu } = useHandleContextMenu();
  const open = (x: number, y: number) => openHandleContextMenu(nodeId, id, type, { x, y });
  return (
    <Handle
      type={type}
      position={type === 'source' ? Position.Right : Position.Left}
      id={id}
      className="node-handle"
      style={style}
      role="button"
      tabIndex={0}
      aria-label={label}
      title={`${label}: drag, or press Enter`}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        open(e.clientX, e.clientY);
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        e.stopPropagation();
        const { right, top } = e.currentTarget.getBoundingClientRect();
        open(right, top);
      }}
    />
  );
}
