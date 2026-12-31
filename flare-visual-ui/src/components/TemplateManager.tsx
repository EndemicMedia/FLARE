/** The example gallery and the user's own saved templates. */
import { useState, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { FiBookOpen, FiSearch, FiTrash2, FiX } from 'react-icons/fi';
import { useFlareWorkflowStore } from '../store/flareWorkflowStore';
import type { WorkflowData } from '../utils/workflowPersistence';
import { logger } from '../utils/logger';
import { readTemplates, writeTemplates } from '../utils/templates';
import { checkGraph, stripRuntimeState } from '../utils/sanitizeWorkflow';
import { GALLERY, searchGallery, type StoredTemplate } from '../constants/gallery';
import { formatCalls } from '../utils/runReport';
import { useDialog } from '../hooks/useDialog';
import { CommandText } from './CommandText';

export function TemplateManager() {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="tb-btn outlined"
        data-gallery-button
        title="Browse examples and your own templates"
        aria-haspopup="dialog"
      >
        <FiBookOpen />
        Examples
      </button>
      {open && createPortal(<GalleryDialog onClose={close} />, document.body)}
    </>
  );
}

const CATEGORIES = [...new Set(GALLERY.map((entry) => entry.category))];

function GalleryDialog({ onClose }: { onClose: () => void }) {
  const [tab, setTab] = useState<'examples' | 'mine'>('examples');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const loadWorkflow = useFlareWorkflowStore((state) => state.loadWorkflow);

  const dialog = useDialog<HTMLDivElement>(onClose);

  // Arrow keys move between the two tabs.
  const switchTab = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    const next = tab === 'examples' ? 'mine' : 'examples';
    setTab(next);
    e.currentTarget.querySelector<HTMLElement>(`[data-tab="${next}"]`)?.focus();
  };

  const load = (workflow: () => WorkflowData | undefined) => {
    try {
      const data = workflow();
      if (!Array.isArray(data?.nodes) || !Array.isArray(data.edges)) {
        throw new Error('the saved entry holds no workflow.');
      }
      const { nodes, edges, notice } = checkGraph(data.nodes, data.edges);
      // As with files and links, nothing of an earlier run comes along.
      loadWorkflow({ ...data, nodes: stripRuntimeState(nodes), edges, notice });
      onClose();
    } catch (error) {
      logger.error('Template cannot be loaded:', error);
      setProblem(`This one cannot be loaded: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const found = searchGallery(GALLERY, query, category);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-label="Examples and templates"
        className="gallery"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="gallery-header">
          <div className="gallery-tabs" role="tablist" onKeyDown={switchTab}>
            <button role="tab" data-tab="examples" tabIndex={tab === 'examples' ? 0 : -1} aria-selected={tab === 'examples'} onClick={() => setTab('examples')}>
              Examples
            </button>
            <button role="tab" data-tab="mine" tabIndex={tab === 'mine' ? 0 : -1} aria-selected={tab === 'mine'} onClick={() => setTab('mine')}>
              My templates
            </button>
          </div>
          <button className="tb-btn icon" onClick={onClose} title="Close" aria-label="Close">
            <FiX />
          </button>
        </div>

        {problem && (
          <p role="alert" className="node-error">
            {problem}
          </p>
        )}

        {tab === 'examples' ? (
          <>
            <div className="gallery-search">
              <FiSearch />
              <input
                autoFocus
                type="search"
                aria-label="Search examples"
                placeholder="Search by task, operation or model..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
            <div className="gallery-categories">
              {[null, ...CATEGORIES].map((name) => (
                <button key={name ?? 'all'} aria-pressed={category === name} onClick={() => setCategory(name)}>
                  {name ?? 'All'}
                </button>
              ))}
            </div>
            <h2 className="sr-only">Examples</h2>
            {found.length === 0 ? (
              <p className="gallery-empty">No example matches.</p>
            ) : (
              <ul className="gallery-grid">
                {found.map((entry) => (
                  <li key={entry.id} className="gallery-card">
                    <h3>{entry.title}</h3>
                    <p>{entry.description}</p>
                    <code className="command-text">
                      <CommandText text={entry.preview} />
                    </code>
                    <div className="gallery-card-foot">
                      <span>
                        {entry.category}, {entry.calls === null ? '1 image job' : `≤ ${formatCalls(entry.calls)}`}
                      </span>
                      <button className="tb-btn outlined" onClick={() => load(entry.workflow)}>
                        Load
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </>
        ) : (
          <MyTemplates onLoad={(workflow) => load(() => workflow)} />
        )}
      </div>
    </div>
  );
}

function MyTemplates({ onLoad }: { onLoad: (workflow: WorkflowData) => void }) {
  const [templates, setTemplates] = useState(readTemplates);
  const [name, setName] = useState('');
  const nodes = useFlareWorkflowStore((state) => state.nodes);
  const edges = useFlareWorkflowStore((state) => state.edges);

  const store = (updated: StoredTemplate[]) => {
    writeTemplates(updated);
    setTemplates(updated);
  };

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    store([
      ...readTemplates(),
      {
        id: `tpl-${Date.now()}`,
        name: trimmed,
        savedAt: new Date().toISOString(),
        workflow: {
          version: '1.0.0',
          nodes: stripRuntimeState(nodes),
          edges,
          metadata: { name: trimmed, updatedAt: new Date().toISOString() },
        },
      },
    ]);
    setName('');
  };

  const formatDate = (iso: string) =>
    iso ? new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '';

  return (
    <div className="my-templates">
      <form onSubmit={save}>
        <input
          autoFocus
          type="text"
          className="param-input"
          aria-label="Template name"
          placeholder="Name the current workflow..."
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <button type="submit" className="tb-btn primary" disabled={!name.trim()}>
          Save current
        </button>
      </form>
      {templates.length === 0 ? (
        <p className="gallery-empty">Nothing saved yet. Templates are kept in this browser.</p>
      ) : (
        <ul>
          {templates.map((template) => (
            <li key={template.id}>
              <span>
                <strong>{template.name}</strong> <small>{formatDate(template.savedAt)}</small>
              </span>
              <button className="tb-btn outlined" onClick={() => onLoad(template.workflow)}>
                Load
              </button>
              <button
                className="tb-btn icon"
                title="Delete template"
                aria-label={`Delete template ${template.name}`}
                onClick={() => store(readTemplates().filter((t) => t.id !== template.id))}
              >
                <FiTrash2 />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
