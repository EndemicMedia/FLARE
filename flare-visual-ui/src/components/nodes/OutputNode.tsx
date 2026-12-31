import { memo, useState } from 'react';
import type { NodeProps } from 'reactflow';
import type { OutputNodeData } from '../../types/nodes';
import { FiCheck, FiDownload, FiEye, FiCopy, FiCode, FiMaximize2, FiX } from 'react-icons/fi';
import { useFlareWorkflowStore } from '../../store/flareWorkflowStore';
import { FlareHandle } from './FlareHandle';
import { NotConnected } from './NotConnected';
import { compileGraphToFlare } from '../../utils/graphToFlare';
import { imageFileName } from '../../engine/imageGeneration';
import { Markdown } from '../Markdown';
import { RunDetails, StatusBadge } from '../RunDetails';
import { LiveAnswers } from '../LiveAnswers';
import { ReadingView } from '../ReadingView';
import '../../styles/nodes.css';

// Prevent drag from blocking button clicks
const stopPropagation = (e: React.MouseEvent) => e.stopPropagation();

export const OutputNode = memo(function OutputNode({ data, id, selected }: NodeProps<OutputNodeData>) {
  const updateNode = useFlareWorkflowStore((state) => state.updateNode);
  const removeNode = useFlareWorkflowStore((state) => state.removeNode);
  const [copied, setCopied] = useState(false);
  const [reading, setReading] = useState(false);
  // The content is of an earlier command once the graph says something else.
  const stale = useFlareWorkflowStore((state) => {
    if (!data.ranCommand || !data.content) return false;
    const { workflows } = compileGraphToFlare(state.nodes, state.edges);
    const now = workflows.find((w) => w.outputIds.includes(id));
    return !now || [...now.needs.map((i) => workflows[i].text), now.text].join('\n\n') !== data.ranCommand;
  });
  const images = data.imageUrls ?? (data.imageUrl ? [data.imageUrl] : []);

  const handleCopy = () => {
    if (!data.content) return;
    navigator.clipboard
      ?.writeText(data.content)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      })
      .catch(() => {});
  };

  const handleDisplayModeChange = (mode: OutputNodeData['displayMode']) => {
    updateNode(id, { displayMode: mode });
  };

  const renderContent = () => {
    if (images.length > 0) {
      return images.map((url, i) => (
        <figure key={url} className="generated-figure">
          <img src={url} alt={images.length > 1 ? `Generated ${i + 1}` : 'Generated'} className="generated-image" />
          <a className="download-link nodrag" href={url} download={imageFileName(url, i)}>
            <FiDownload aria-hidden="true" /> Download
          </a>
        </figure>
      ));
    }
    if (!data.content) {
      if (data.error) return null; // error div rendered separately below
      const waiting = data.status === 'loading' || data.status === 'running' || data.status === 'queued';
      return waiting ? (
        <LiveAnswers outputId={id} />
      ) : (
        <div className="output-placeholder">No output yet. Run the workflow to see results.</div>
      );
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
        return <Markdown className="output-markdown" source={data.content} />;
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
      <FlareHandle nodeId={id} id="input" type="target" label="Connect an input to this output" />

      <div className="node-header">
        <FiEye className="node-icon" />
        <span className="node-title">Output</span>
        {data.details && <StatusBadge status={data.details.status} />}
      </div>

      <div className="node-content">
        <NotConnected id={id} />
        {/* Text formats mean nothing to an image. */}
        {images.length === 0 && (
          <div className="output-controls">
            <div className="display-mode-selector">
              {([['markdown', 'MD', 'Formatted'], ['text', 'Text', 'Plain text'], ['json', 'JSON', 'JSON']] as const).map(
                ([mode, label, title]) => (
                  <button
                    key={mode}
                    className={`mode-button ${data.displayMode === mode ? 'active' : ''}`}
                    aria-pressed={data.displayMode === mode}
                    onClick={() => handleDisplayModeChange(mode)}
                    onMouseDown={stopPropagation}
                    title={title}
                  >
                    {mode === 'json' && <FiCode size={14} />} {label}
                  </button>
                )
              )}
            </div>

            {data.content && (
              <button
                type="button"
                className="copy-button read-button"
                onClick={() => setReading(true)}
                onMouseDown={stopPropagation}
                title="Read on the whole screen"
              >
                <FiMaximize2 size={14} /> Read
              </button>
            )}
            {data.content && (
              <button
                className="copy-button"
                onClick={handleCopy}
                onMouseDown={stopPropagation}
                title="Copy to clipboard"
              >
                {copied ? <FiCheck size={14} /> : <FiCopy size={14} />} {copied ? 'Copied' : 'Copy'}
              </button>
            )}
          </div>
        )}

        {stale && (
          <div className="node-stale" role="note">
            Out of date: the workflow changed after this run.
          </div>
        )}

        {data.warning && (
          <div className="node-notice selectable nodrag" role="note">{data.warning}</div>
        )}

        {(data.content || images.length > 0 || !data.error) && (
          <div className="output-display selectable nodrag nowheel" tabIndex={0}>{renderContent()}</div>
        )}

        {data.details && <RunDetails details={data.details} />}
        {reading && data.content && (
          <ReadingView content={data.content} plain={data.displayMode !== 'markdown'} onClose={() => setReading(false)} />
        )}
      </div>

      {data.error && (
        <div className="node-error selectable nodrag nowheel">{data.error}</div>
      )}
    </div>
  );
});
