/**
 * The graph written out: the command that Run would execute, what it does in
 * words, and the way into the text editor.
 */
import { useMemo, useState } from 'react';
import { FiCheck, FiCopy, FiEdit2 } from 'react-icons/fi';
import { useFlareWorkflowStore } from '../store/flareWorkflowStore';
import { compileGraphToFlare } from '../utils/graphToFlare';
import { describeCommands } from '../utils/commandText';
import { CommandText } from './CommandText';

export function CommandDock({ editing, onEdit }: { editing: boolean; onEdit: () => void }) {
  const nodes = useFlareWorkflowStore((state) => state.nodes);
  const edges = useFlareWorkflowStore((state) => state.edges);
  const draft = useFlareWorkflowStore((state) => state.syntaxDraft);
  const [copied, setCopied] = useState(false);

  const compiled = useMemo(() => (nodes.length > 0 ? compileGraphToFlare(nodes, edges) : null), [nodes, edges]);
  const text = draft ?? compiled?.flareCommand ?? '';
  const reading = describeCommands(text);
  const makesImages = nodes.some((n) => n.type === 'imageGeneration');
  const problem = text
    ? null
    : (compiled?.errors[0] ??
      (makesImages ? 'Images come from the Image node: there is no FLARE command to show.' : 'Nothing to run yet.'));

  const copy = () => {
    navigator.clipboard
      ?.writeText(text)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      })
      .catch(() => {});
  };

  return (
    <footer className="command-dock">
      {!editing && (
        <div className="command-line">
          {/* The command stays readable to screen readers: only "Edit text" is the button. */}
          <div className="command-open" onClick={onEdit} title={text || undefined}>
            {text ? (
              <code className="command-text">
                <CommandText text={text} />
              </code>
            ) : (
              <span className="command-problem">{problem}</span>
            )}
            <button type="button" className="command-edit" aria-label="Edit as FLARE text">
              <FiEdit2 aria-hidden="true" /> <span>Edit text</span>
            </button>
          </div>
          {text && (
            <button type="button" className="tb-btn icon outlined" onClick={copy} aria-label="Copy command" title="Copy the command">
              {copied ? <FiCheck /> : <FiCopy />}
            </button>
          )}
        </div>
      )}
      <p className="command-reading">{reading}</p>
      <div className="graph-counts">
        <span>Nodes: {nodes.length}</span>
        <span>Connections: {edges.length}</span>
      </div>
    </footer>
  );
}
