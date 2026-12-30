import { memo } from 'react';
import { Handle, Position } from 'reactflow';
import type { NodeProps } from 'reactflow';
import type { OutputNodeData } from '../../types/nodes';
import { FiEye, FiCopy, FiCode, FiX } from 'react-icons/fi';
import { useFlareWorkflowStore } from '../../store/flareWorkflowStore';
import { useHandleContextMenu } from '../../contexts/HandleContextMenuContext';
import '../../styles/nodes.css';

// Prevent drag from blocking button clicks
const stopPropagation = (e: React.MouseEvent) => e.stopPropagation();

export const OutputNode = memo(function OutputNode({ data, id, selected }: NodeProps<OutputNodeData>) {
  const updateNode = useFlareWorkflowStore((state) => state.updateNode);
  const removeNode = useFlareWorkflowStore((state) => state.removeNode);
  const { openHandleContextMenu } = useHandleContextMenu();

  const handleCopy = () => {
    if (data.content) {
      navigator.clipboard.writeText(data.content);
    }
  };

  const handleDisplayModeChange = (mode: OutputNodeData['displayMode']) => {
    updateNode(id, { displayMode: mode });
  };

  const renderContent = () => {
    if (data.imageUrl) {
      return <img src={data.imageUrl} alt="Generated" className="generated-image" />;
    }
    if (!data.content) {
      if (data.error) return null; // error div rendered separately below
      return <div className="output-placeholder">No output yet. Run the workflow to see results.</div>;
    }

    switch (data.displayMode) {
      case 'json':
        try {
          const formatted = JSON.stringify(JSON.parse(data.content), null, 2);
          return <pre className="output-json">{formatted}</pre>;
        } catch {
          return <pre className="output-text">{data.content}</pre>;
        }
      case 'markdown':
        return <div className="output-markdown">{data.content}</div>;
      case 'text':
      default:
        return <div className="output-text">{data.content}</div>;
    }
  };

  return (
    <div className={`flare-node output-node ${data.status || 'idle'} ${selected ? 'selected' : ''}`}>
      <button className="node-close-btn" onClick={(e) => { e.stopPropagation(); removeNode(id); }} title="Remove node">
        <FiX size={14} />
      </button>
      <Handle
        type="target"
        position={Position.Left}
        id="input"
        className="node-handle"
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          openHandleContextMenu(id, 'input', 'target', { x: e.clientX, y: e.clientY });
        }}
      />

      <div className="node-header">
        <FiEye className="node-icon" />
        <span className="node-title">Output</span>
      </div>

      <div className="node-content">
        <div className="output-controls">
          <div className="display-mode-selector">
            <button
              className={`mode-button ${data.displayMode === 'text' ? 'active' : ''}`}
              onClick={() => handleDisplayModeChange('text')}
              onMouseDown={stopPropagation}
              title="Text mode"
            >
              Text
            </button>
            <button
              className={`mode-button ${data.displayMode === 'json' ? 'active' : ''}`}
              onClick={() => handleDisplayModeChange('json')}
              onMouseDown={stopPropagation}
              title="JSON mode"
            >
              <FiCode size={14} /> JSON
            </button>
            <button
              className={`mode-button ${data.displayMode === 'markdown' ? 'active' : ''}`}
              onClick={() => handleDisplayModeChange('markdown')}
              onMouseDown={stopPropagation}
              title="Markdown source"
            >
              MD
            </button>
          </div>

          {data.content && (
            <button
              className="copy-button"
              onClick={handleCopy}
              onMouseDown={stopPropagation}
              title="Copy to clipboard"
            >
              <FiCopy size={14} /> Copy
            </button>
          )}
        </div>

        {data.warning && (
          <div className="node-notice selectable nodrag" role="note">{data.warning}</div>
        )}

        <div className="output-display selectable nodrag nowheel">
          {renderContent()}
        </div>
      </div>

      {data.error && (
        <div className="node-error selectable nodrag nowheel">{data.error}</div>
      )}
    </div>
  );
});
