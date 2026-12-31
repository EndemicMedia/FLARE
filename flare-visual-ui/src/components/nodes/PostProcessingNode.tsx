import { memo, useEffect, useMemo } from 'react';
import { useUpdateNodeInternals, type NodeProps } from 'reactflow';
import { modelOperations } from '@flare/core';
import type { PostProcessingNodeData } from '../../types/nodes';
import { FiFilter, FiPlus, FiMinus, FiX, FiAlignLeft, FiAward, FiLayers, FiColumns, FiMaximize2, FiCheckCircle } from 'react-icons/fi';
import { POST_PROCESSING_OPERATIONS, getOperationById } from '../../constants/postProcessing';
import { useFlareWorkflowStore } from '../../store/flareWorkflowStore';
import { FlareHandle } from './FlareHandle';
import { NotConnected } from './NotConnected';
import { LegacyModelNote } from './LegacyModelNote';
import { SingleModelSelector } from './SingleModelSelector';
import { runMeta, stepSummary } from '../../utils/runReport';
import '../../styles/nodes.css';

const ICONS: Record<string, typeof FiFilter> = {
  'align-left': FiAlignLeft,
  award: FiAward,
  layers: FiLayers,
  columns: FiColumns,
  maximize: FiMaximize2,
  filter: FiFilter,
  'check-circle': FiCheckCircle,
};

// Prevent drag from blocking button clicks
const stopPropagation = (e: React.MouseEvent) => e.stopPropagation();

export const PostProcessingNode = memo(function PostProcessingNode({ data, id, selected }: NodeProps<PostProcessingNodeData>) {
  const updateNode = useFlareWorkflowStore((state) => state.updateNode);
  const removeNode = useFlareWorkflowStore((state) => state.removeNode);
  const edges = useFlareWorkflowStore((state) => state.edges);

  // Track number of inputs - start with data.inputCount or count connected edges
  const connectedInputCount = useMemo(() => {
    return edges.filter(e => e.target === id).length;
  }, [edges, id]);

  // Use the higher of declared inputs or connected inputs
  const inputCount = Math.max(data.inputCount || 2, connectedInputCount);

  const addInput = () => {
    const newCount = (data.inputCount || 2) + 1;
    updateNode(id, { inputCount: newCount });
  };

  const removeInput = () => {
    const currentCount = data.inputCount || 2;
    if (currentCount > 2) {
      updateNode(id, { inputCount: currentCount - 1 });
    }
  };

  // React Flow measures handles once: it must be told when their number changes,
  // or edges to a new input are not drawn and the others end in the old places.
  const updateNodeInternals = useUpdateNodeInternals();
  useEffect(() => updateNodeInternals(id), [id, inputCount, updateNodeInternals]);

  const currentOperation = getOperationById(data.operation);

  // Generate input handles dynamically
  const inputHandles = useMemo(() => {
    const handles = [];
    const handleCount = inputCount;

    for (let i = 0; i < handleCount; i++) {
      // Distribute handles vertically
      const topPercent = handleCount === 1 ? 50 : 20 + (i * 60 / (handleCount - 1));
      handles.push(
        <FlareHandle
          key={`${id}-input-${i}`}
          nodeId={id}
          id={`input-${i}`}
          type="target"
          label={`Connect answer ${i + 1} to this operation`}
          style={{ top: `${topPercent}%` }}
        />
      );
    }
    return handles;
  }, [id, inputCount]);

  return (
    <div className={`flare-node post-processing-node ${data.status || 'idle'} ${selected ? 'selected' : ''}`}>
      <button className="node-close-btn" onClick={(e) => { e.stopPropagation(); removeNode(id); }} title="Remove node">
        <FiX size={14} />
      </button>
      {/* Dynamic Input Handles */}
      {inputHandles}

      <div className="node-header">
        <FiFilter className="node-icon" />
        <span className="node-title">Operation</span>

        {/* Input count controls */}
        <div className="input-controls" onMouseDown={stopPropagation}>
          <button
            className="input-control-btn"
            onClick={removeInput}
            disabled={(data.inputCount || 2) <= 2}
            title="Remove input"
          >
            <FiMinus size={12} />
          </button>
          <span className="input-count" title="Number of inputs">
            {inputCount}
          </span>
          <button
            className="input-control-btn"
            onClick={addInput}
            title="Add input"
          >
            <FiPlus size={12} />
          </button>
        </div>
      </div>

      <div className="node-content">
        <NotConnected id={id} />
        <div className="operation-selector">
          {POST_PROCESSING_OPERATIONS.map(op => {
            const isSelected = op.id === data.operation;
            const Icon = ICONS[op.icon] ?? FiFilter;
            return (
              <button
                key={op.id}
                className={`operation-chip ${isSelected ? 'selected' : ''}`}
                aria-pressed={isSelected}
                onClick={() => updateNode(id, { operation: op.id as PostProcessingNodeData['operation'] })}
                onMouseDown={stopPropagation}
                title={op.description}
              >
                <span className="operation-icon" aria-hidden="true"><Icon /></span>
                <span className="operation-name">{op.name}</span>
              </button>
            );
          })}
        </div>

        {currentOperation && (
          <div className="operation-description">
            {currentOperation.description}
          </div>
        )}

        {/* comb and filter call no model, so they take none. */}
        {modelOperations.has(data.operation) && (
          <div className="operation-model">
            <span className="param-label">{data.operation === 'vote' ? 'Judge model' : 'Model for this step'}</span>
            <SingleModelSelector
              selectedModel={data.model ?? null}
              onModelChange={(model) => updateNode(id, { model })}
              unsetLabel="First model that answered"
              onUnset={() => updateNode(id, { model: undefined })}
            />
            <LegacyModelNote model={data.model} />
          </div>
        )}

        {/* Connected inputs indicator */}
        <div className="connected-inputs-info">
          {connectedInputCount} input{connectedInputCount !== 1 ? 's' : ''} connected
        </div>

        {data.report?.map((step, i) => (
          <div key={i} className={`step-report ${step.outcome}`}>
            <div>{stepSummary(step)}</div>
            <div className="run-meta">{runMeta({ ...step, model: step.model ?? '' })}</div>
          </div>
        ))}

        {data.result && (
          <div className="processing-result">
            <div className="result-label">Result</div>
            <div className="result-content selectable nodrag nowheel" tabIndex={0}>{data.result}</div>
          </div>
        )}
      </div>

      {data.error && (
        <div className="node-error selectable nodrag nowheel">{data.error}</div>
      )}

      <FlareHandle nodeId={id} id="output" type="source" label="Connect the result of this operation" />
    </div>
  );
});
