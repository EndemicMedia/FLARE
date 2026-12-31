import { memo } from 'react';
import type { NodeProps } from 'reactflow';
import type { TextInputNodeData } from '../../types/nodes';
import { FiEdit3, FiX } from 'react-icons/fi';
import { useFlareWorkflowStore } from '../../store/flareWorkflowStore';
import { FlareHandle } from './FlareHandle';
import { NotConnected } from './NotConnected';
import { logger } from '../../utils/logger';
import { CommandSettings } from './CommandSettings';
import '../../styles/nodes.css';

// Prevent drag from blocking input interactions
const stopPropagation = (e: React.MouseEvent) => e.stopPropagation();

export const TextInputNode = memo(function TextInputNode({ data, id, selected }: NodeProps<TextInputNodeData>) {
  const updateNode = useFlareWorkflowStore((state) => state.updateNode);
  const removeNode = useFlareWorkflowStore((state) => state.removeNode);
  // A prompt that only describes an image has no command to set up.
  const imageOnly = useFlareWorkflowStore((state) => {
    const targets = state.edges.filter((e) => e.source === id).map((e) => state.nodes.find((n) => n.id === e.target));
    return targets.length > 0 && targets.every((n) => n?.type === 'imageGeneration');
  });

  logger.debug(`TextInputNode rendering - id: ${id}, selected: ${selected}`, data);

  const handleTextChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    updateNode(id, { text: e.target.value });
  };

  return (
    <div className={`flare-node text-input-node ${data.status || 'idle'} ${selected ? 'selected' : ''}`}>
      <button className="node-close-btn" onClick={(e) => { e.stopPropagation(); removeNode(id); }} title="Remove node">
        <FiX size={14} />
      </button>

      <div className="node-header">
        <FiEdit3 className="node-icon" />
        <span className="node-title">Prompt</span>
      </div>

      <div className="node-content">
        <NotConnected id={id} />
        <textarea
          className="text-input-field nodrag nowheel"
          value={data.text || ''}
          onChange={handleTextChange}
          onMouseDown={stopPropagation}
          placeholder={data.placeholder || 'Enter your prompt here...'}
          rows={4}
          aria-label="Prompt"
        />
        {!imageOnly && <CommandSettings id={id} data={data} />}
      </div>

      {data.error && (
        <div className="node-error selectable nodrag nowheel">{data.error}</div>
      )}

      <FlareHandle nodeId={id} id="output" type="source" label="Connect this prompt" />
    </div>
  );
});
