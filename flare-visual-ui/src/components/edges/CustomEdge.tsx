import { memo } from 'react';
import { BaseEdge, EdgeLabelRenderer, getBezierPath, type EdgeProps } from 'reactflow';
import { FiX } from 'react-icons/fi';
import { useFlareWorkflowStore } from '../../store/flareWorkflowStore';

/** While a node works, its inputs flow towards it. */
const FLOWING = { stroke: 'var(--flare)', strokeWidth: 2.25, strokeDasharray: '7 5', animation: 'flow 0.6s linear infinite' };

export const CustomEdge = memo(function CustomEdge({
    id,
    target,
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
    selected,
    style,
    markerEnd
}: EdgeProps) {
    const removeEdge = useFlareWorkflowStore((state) => state.removeEdge);
    const working = useFlareWorkflowStore((state) => {
        const status = state.nodes.find((n) => n.id === target)?.data.status;
        return status === 'loading' || status === 'running';
    });

    const [edgePath, labelX, labelY] = getBezierPath({
        sourceX,
        sourceY,
        sourcePosition,
        targetX,
        targetY,
        targetPosition,
    });

    const handleDelete = (e: React.MouseEvent) => {
        e.stopPropagation();
        removeEdge(id);
    };

    return (
        <>
            <BaseEdge
                path={edgePath}
                markerEnd={markerEnd}
                style={working ? { ...style, ...FLOWING } : style}
            />
            {selected && (
                <EdgeLabelRenderer>
                    <button
                        className="edge-delete-button nodrag nopan"
                        style={{
                            position: 'absolute',
                            transform: `translate(-50%, -50%) translate(${labelX}px,${labelY}px)`,
                            pointerEvents: 'all',
                        }}
                        onClick={handleDelete}
                        title="Delete connection"
                    >
                        <FiX size={14} />
                    </button>
                </EdgeLabelRenderer>
            )}
        </>
    );
});
