import { useEffect, useState } from 'react';
import { useFlareWorkflowStore } from '../store/flareWorkflowStore';
import { compileGraphToFlare } from '../utils/graphToFlare';
import { applySyntaxDraft } from '../utils/applySyntaxDraft';
import { FiCode, FiAlertCircle, FiCopy, FiX } from 'react-icons/fi';
import { CommandText } from './CommandText';

/** The parameters of the language, in the order they are written. */
const REFERENCE: [string, string][] = [
  ['model:a,b', 'Models to ask; an id may repeat'],
  ['temp:0.7', 'Temperature, 0 to 2'],
  ['max:600', 'Most tokens per answer'],
  ['system:`…`', 'System prompt'],
  ['strict', 'Fail instead of falling back'],
  ['exact', 'Never ask a model the command does not name'],
  ['vote sum diff exp', 'Operations in order; vote:model picks the model'],
  ['comb filter majority', 'Operations that call no model'],
  ['let:name', 'Name the result; {$name} in another prompt uses it'],
  ['first:a,b', 'Ask model:… only if these two disagree'],
  ['first:a check:j', 'Ask model:… only if j rejects the answer of a'],
];

export const SyntaxView = ({ onClose }: { onClose: () => void }) => {
  const nodes = useFlareWorkflowStore((state) => state.nodes);
  const edges = useFlareWorkflowStore((state) => state.edges);
  /** The user's unapplied text; null shows the compiled graph. */
  const draft = useFlareWorkflowStore((state) => state.syntaxDraft);
  const setDraft = useFlareWorkflowStore((state) => state.setSyntaxDraft);
  const [parseError, setParseError] = useState<string | null>(null);

  // A hidden pane must not keep an invisible draft that blocks Run.
  useEffect(() => () => setDraft(null), [setDraft]);

  const compiled = nodes.length > 0 ? compileGraphToFlare(nodes, edges) : null;
  const syntax = draft ?? compiled?.flareCommand ?? '';
  const error = draft === null ? compiled?.errors.join('\n') : parseError;
  const warnings = draft === null ? (compiled?.warnings ?? []) : [];

  const apply = () => setParseError(applySyntaxDraft());

  const revert = () => {
    setDraft(null);
    setParseError(null);
  };

  return (
    <aside className="syntax-pane" aria-label="Syntax">
      <div className="syntax-head">
        <h2>
          <FiCode aria-hidden="true" /> FLARE Syntax
        </h2>
        <div className="tb-group">
          <button
            type="button"
            className="tb-btn outlined"
            disabled={!syntax}
            onClick={() => navigator.clipboard?.writeText(syntax).catch(() => {})}
            title="Copy the command"
          >
            <FiCopy /> Copy
          </button>
          <button type="button" className="tb-btn icon" onClick={onClose} aria-label="Close syntax pane" title="Close">
            <FiX />
          </button>
        </div>
      </div>

      <div className="syntax-body">
        <p className="syntax-help">Edit the FLARE command, then press Apply or leave the field to update the graph.</p>

        <textarea
          aria-label="FLARE command"
          value={syntax}
          onChange={(e) => {
            setDraft(e.target.value);
            setParseError(null);
          }}
          onBlur={apply}
          className="syntax-editor"
          placeholder="{ flare model:auto `Enter your prompt...` }"
          spellCheck={false}
        />

        {draft !== null && (
          <div className="syntax-actions">
            <button type="button" onClick={apply} className="tb-btn primary">
              Apply
            </button>
            {/* preventDefault keeps the textarea from applying on blur first */}
            <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={revert} className="tb-btn outlined">
              Revert
            </button>
          </div>
        )}

        {error && (
          <div role="alert" className="syntax-message error">
            <FiAlertCircle />
            <span>{error}</span>
          </div>
        )}

        {warnings.length > 0 && (
          <ul aria-label="Warnings" className="syntax-message warning flex-col">
            {warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        )}

        <details className="syntax-reference">
          <summary>Language reference</summary>
          <p>
            <code className="command-text">
              <CommandText text={'{ flare model:auto `question` }'} />
            </code>
          </p>
          <dl>
            {REFERENCE.map(([syntaxPart, meaning]) => (
              <div key={syntaxPart}>
                <dt>
                  <code>{syntaxPart}</code>
                </dt>
                <dd>{meaning}</dd>
              </div>
            ))}
          </dl>
        </details>
      </div>
    </aside>
  );
};
