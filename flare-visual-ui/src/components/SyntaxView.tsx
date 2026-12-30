import { useEffect, useState } from 'react';
import { useFlareWorkflowStore } from '../store/flareWorkflowStore';
import { compileGraphToFlare } from '../utils/graphToFlare';
import { applySyntaxDraft } from '../utils/applySyntaxDraft';
import { FiCode, FiAlertCircle } from 'react-icons/fi';

export const SyntaxView = () => {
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
    <div className="flex flex-col h-full bg-white dark:bg-gray-900 border-l border-gray-200 dark:border-gray-700 w-96 shadow-lg">
      <div className="flex items-center justify-between px-4 py-3 border-b dark:border-gray-700 bg-gray-50 dark:bg-gray-800">
        <div className="flex items-center gap-2 text-gray-700 dark:text-gray-200 font-medium">
          <FiCode />
          <span>FLARE Syntax</span>
        </div>
      </div>

      <div className="flex-1 p-4 flex flex-col gap-2">
        <p className="text-xs text-gray-600 dark:text-gray-400 mb-2">
          Edit the FLARE command, then press Apply or leave the field to update the graph.
        </p>

        <textarea
          aria-label="FLARE command"
          value={syntax}
          onChange={(e) => {
            setDraft(e.target.value);
            setParseError(null);
          }}
          onBlur={apply}
          className="flex-1 w-full p-3 font-mono text-sm border dark:border-gray-700 rounded-md focus:ring-2 focus:ring-blue-500 focus:border-blue-500 resize-none bg-gray-50 dark:bg-gray-800 text-gray-800 dark:text-gray-100"
          placeholder="{ flare model:auto `Enter your prompt...` }"
          spellCheck={false}
        />

        {draft !== null && (
          <div className="flex gap-2">
            <button type="button" onClick={apply} className="px-3 py-1.5 bg-blue-600 text-white text-sm rounded">
              Apply
            </button>
            {/* preventDefault keeps the textarea from applying on blur first */}
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={revert}
              className="px-3 py-1.5 bg-gray-200 dark:bg-gray-700 text-gray-800 dark:text-gray-100 text-sm rounded"
            >
              Revert
            </button>
          </div>
        )}

        {warnings.length > 0 && (
          <ul
            aria-label="Warnings"
            className="p-3 text-sm text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-950 rounded border border-amber-200 dark:border-amber-800"
          >
            {warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        )}

        {error && (
          <div role="alert" className="flex items-start gap-2 p-3 text-sm text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950 rounded border border-red-200 dark:border-red-800">
            <FiAlertCircle className="mt-0.5 flex-shrink-0" />
            <span className="whitespace-pre-line">{error}</span>
          </div>
        )}
      </div>
    </div>
  );
};
