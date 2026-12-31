import { memo } from 'react';
import type { NodeProps } from 'reactflow';
import type { ModelQueryNodeData } from '../../types/nodes';
import { FiCpu, FiCopy, FiX } from 'react-icons/fi';
import { SingleModelSelector } from './SingleModelSelector';
import { useFlareWorkflowStore } from '../../store/flareWorkflowStore';
import { FlareHandle } from './FlareHandle';
import { NotConnected } from './NotConnected';
import { LegacyModelNote } from './LegacyModelNote';
import { runMeta } from '../../utils/runReport';
import { logger } from '../../utils/logger';
import '../../styles/nodes.css';

export const ModelQueryNode = memo(function ModelQueryNode({ data, id, selected }: NodeProps<ModelQueryNodeData>) {
  const updateNode = useFlareWorkflowStore((state) => state.updateNode);
  const removeNode = useFlareWorkflowStore((state) => state.removeNode);
  const duplicateModelNode = useFlareWorkflowStore((state) => state.duplicateModelNode);

  logger.debug(`ModelQueryNode rendering - id: ${id}, selected: ${selected}`, data);

  // Get the first model from the array (for backwards compatibility)
  const selectedModel = data.models?.[0] || data.model || null;

  const handleModelChange = (model: string) => {
    // Store as single model for new architecture, but keep models array for backwards compat
    updateNode(id, { model, models: [model] });
  };

  return (
    <div className={`flare-node model-query-node ${data.status || 'idle'} ${selected ? 'selected' : ''}`}>
      <button className="node-close-btn" onClick={(e) => { e.stopPropagation(); removeNode(id); }} title="Remove node">
        <FiX size={14} />
      </button>

      <FlareHandle nodeId={id} id="input" type="target" label="Connect an input to this model" />

      <div className="node-header">
        <FiCpu className="node-icon" />
        <span className="node-title">Model</span>
        <button
          type="button"
          className="header-action nodrag"
          title="Ask again: add a copy with the same connections"
          aria-label="Duplicate model"
          onClick={(e) => { e.stopPropagation(); duplicateModelNode(id); }}
        >
          <FiCopy size={13} />
        </button>
      </div>

      <div className="node-content">
        <NotConnected id={id} />
        {/* Single Model Selector */}
        <SingleModelSelector
          selectedModel={selectedModel}
          onModelChange={handleModelChange}
        />

        {(data.models?.length ?? 0) > 1 && (
          <div className="param-help">Also asks: {data.models.slice(1).join(', ')}</div>
        )}

        {(data.models?.length ? data.models : [selectedModel]).map((model, i) => (
          <LegacyModelNote key={i} model={model} />
        ))}

        {!selectedModel && (
          <div className="node-warning">Select a model</div>
        )}

        {/* Result display */}
        {data.result && (
          <div className="model-result">
            <div className="result-label">Answer</div>
            <div className="result-text selectable nodrag nowheel" tabIndex={0}>{data.result}</div>
          </div>
        )}

        {data.report?.filter((run) => run.ok).map((run, i) => (
          <div key={i} className="run-meta">
            {run.winner && <span className="winner-badge">Vote winner</span>}
            {runMeta(run)}
          </div>
        ))}
      </div>

      {data.error && (
        <div className="node-error selectable nodrag nowheel">{data.error}</div>
      )}

      <FlareHandle nodeId={id} id="output" type="source" label="Connect this model's answer" />
    </div>
  );
});
