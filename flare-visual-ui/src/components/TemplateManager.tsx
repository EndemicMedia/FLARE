import { useState, useEffect, useCallback, useRef } from 'react';
import { FiFolder, FiTrash2 } from 'react-icons/fi';
import { useFlareWorkflowStore } from '../store/flareWorkflowStore';
import type { WorkflowData } from '../utils/workflowPersistence';
import { logger } from '../utils/logger';
import { checkGraph, stripRuntimeState } from '../utils/sanitizeWorkflow';
import { PRESET_TEMPLATES, type StoredTemplate } from '../constants/presetTemplates';

const TEMPLATES_STORAGE_KEY = 'flare_templates';

// ---------------------------------------------------------------------------
// localStorage helpers
// ---------------------------------------------------------------------------

function readTemplates(): StoredTemplate[] {
  try {
    const raw = localStorage.getItem(TEMPLATES_STORAGE_KEY);
    if (!raw) return [];
    return JSON.parse(raw) as StoredTemplate[];
  } catch {
    return [];
  }
}

function writeTemplates(templates: StoredTemplate[]): void {
  try {
    localStorage.setItem(TEMPLATES_STORAGE_KEY, JSON.stringify(templates));
  } catch (err) {
    logger.error('Failed to write templates to localStorage:', err);
  }
}

// ---------------------------------------------------------------------------
// TemplateManager component
// ---------------------------------------------------------------------------

export function TemplateManager() {
  const [open, setOpen] = useState(false);
  const [userTemplates, setUserTemplates] = useState<StoredTemplate[]>([]);
  const [saveName, setSaveName] = useState('');
  const [showSaveInput, setShowSaveInput] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);

  const nodes = useFlareWorkflowStore((state) => state.nodes);
  const edges = useFlareWorkflowStore((state) => state.edges);
  const loadWorkflow = useFlareWorkflowStore((state) => state.loadWorkflow);

  // Load templates from localStorage on mount and whenever panel opens
  useEffect(() => {
    if (open) {
      setUserTemplates(readTemplates());
    }
  }, [open]);

  // Close panel on Escape or when clicking outside
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', onKey);
    const handler = (e: MouseEvent) => {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => {
      document.removeEventListener('mousedown', handler);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const handleSave = useCallback(() => {
    const name = saveName.trim();
    if (!name) return;

    const template: StoredTemplate = {
      id: `tpl-${Date.now()}`,
      name,
      savedAt: new Date().toISOString(),
      workflow: {
        version: '1.0.0',
        nodes: stripRuntimeState(nodes),
        edges,
        metadata: { name, updatedAt: new Date().toISOString() },
      },
    };

    const updated = [...readTemplates(), template];
    writeTemplates(updated);
    setUserTemplates(updated);
    setSaveName('');
    setShowSaveInput(false);
    logger.debug('Template saved:', name);
  }, [saveName, nodes, edges]);

  const handleDelete = useCallback((id: string) => {
    const updated = readTemplates().filter((t) => t.id !== id);
    writeTemplates(updated);
    setUserTemplates(updated);
    logger.debug('Template deleted:', id);
  }, []);

  const handleLoad = useCallback(
    (workflow: WorkflowData) => {
      try {
        loadWorkflow({ ...workflow, ...checkGraph(workflow.nodes, workflow.edges) });
      } catch (error) {
        logger.error('Template cannot be loaded:', error);
        return;
      }
      setOpen(false);
      logger.debug('Template loaded');
    },
    [loadWorkflow]
  );

  const formatDate = (iso: string) => {
    if (!iso) return '';
    try {
      return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    } catch {
      return '';
    }
  };

  return (
    <div className="relative" ref={panelRef}>
      {/* Trigger button */}
      <button
        onClick={() => setOpen((v) => !v)}
        className={`px-4 py-2 border rounded font-medium text-sm flex items-center gap-2 transition-colors ${
          open
            ? 'bg-gray-200 dark:bg-gray-700 text-gray-800 dark:text-gray-100 border-gray-300 dark:border-gray-600'
            : 'bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-200 border-gray-300 dark:border-gray-600 hover:bg-gray-50'
        }`}
        title="Browse and manage workflow templates"
      >
        <FiFolder size={14} />
        Templates
      </button>

      {/* Dropdown panel */}
      {open && (
        <div role="dialog" aria-label="Workflow templates" className="absolute right-0 top-full mt-1 w-80 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-lg shadow-xl z-50 overflow-hidden">
          {/* Header */}
          <div className="px-4 py-3 bg-gray-50 dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between">
            <span className="text-sm font-semibold text-gray-700 dark:text-gray-200">Workflow Templates</span>
            <button
              onClick={() => setOpen(false)}
              className="text-gray-400 hover:text-gray-600 text-xs"
              title="Close"
            >
              ✕
            </button>
          </div>

          {/* Save current workflow */}
          <div className="px-4 py-3 border-b border-gray-100">
            {showSaveInput ? (
              <div className="flex gap-2">
                <input
                  autoFocus
                  type="text"
                  value={saveName}
                  onChange={(e) => setSaveName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleSave();
                    if (e.key === 'Escape') { setShowSaveInput(false); setSaveName(''); }
                  }}
                  placeholder="Template name…"
                  className="flex-1 px-2 py-1.5 text-sm border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-blue-400"
                />
                <button
                  onClick={handleSave}
                  disabled={!saveName.trim()}
                  className="px-3 py-1.5 bg-blue-500 text-white text-sm rounded hover:bg-blue-600 disabled:opacity-40 transition-colors"
                >
                  Save
                </button>
                <button
                  onClick={() => { setShowSaveInput(false); setSaveName(''); }}
                  className="px-2 py-1.5 bg-gray-200 text-gray-600 text-sm rounded hover:bg-gray-300 transition-colors"
                >
                  ✕
                </button>
              </div>
            ) : (
              <button
                onClick={() => setShowSaveInput(true)}
                className="w-full px-3 py-2 bg-blue-50 border border-blue-200 text-blue-700 text-sm rounded hover:bg-blue-100 transition-colors flex items-center gap-2 justify-center font-medium"
              >
                <span>+</span> Save current as template
              </button>
            )}
          </div>

          <div className="max-h-80 overflow-y-auto">
            {/* User templates */}
            {userTemplates.length > 0 && (
              <div>
                <div className="px-4 py-2 bg-gray-50 dark:bg-gray-800 border-b border-gray-100 dark:border-gray-700">
                  <span className="text-xs font-semibold text-gray-500 uppercase tracking-wide">My Templates</span>
                </div>
                {userTemplates.map((tpl) => (
                  <TemplateRow
                    key={tpl.id}
                    name={tpl.name}
                    date={formatDate(tpl.savedAt)}
                    onLoad={() => handleLoad(tpl.workflow)}
                    onDelete={() => handleDelete(tpl.id)}
                  />
                ))}
              </div>
            )}

            {/* Preset templates */}
            <div>
              <div className="px-4 py-2 bg-gray-50 dark:bg-gray-800 border-b border-gray-100 dark:border-gray-700">
                <span className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Presets</span>
              </div>
              {PRESET_TEMPLATES.map((tpl) => (
                <TemplateRow
                  key={tpl.id}
                  name={tpl.name}
                  isPreset
                  onLoad={() => handleLoad(tpl.workflow)}
                />
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// TemplateRow sub-component
// ---------------------------------------------------------------------------

interface TemplateRowProps {
  name: string;
  date?: string;
  isPreset?: boolean;
  onLoad: () => void;
  onDelete?: () => void;
}

function TemplateRow({ name, date, isPreset, onLoad, onDelete }: TemplateRowProps) {
  return (
    <div className="flex items-center gap-2 px-4 py-2.5 hover:bg-gray-50 dark:hover:bg-gray-800 border-b border-gray-50 dark:border-gray-800 last:border-0 group">
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-1.5">
          <span className="text-sm text-gray-800 dark:text-gray-100 truncate font-medium">{name}</span>
          {isPreset && (
            <span className="text-xs bg-indigo-100 text-indigo-600 px-1.5 py-0.5 rounded font-medium flex-shrink-0">
              Preset
            </span>
          )}
        </div>
        {date && <span className="text-xs text-gray-400">{date}</span>}
      </div>
      <button
        onClick={onLoad}
        className="px-2.5 py-1 bg-green-500 text-white text-xs rounded hover:bg-green-600 transition-colors font-medium flex-shrink-0"
      >
        Load
      </button>
      {onDelete && (
        <button
          onClick={onDelete}
          className="p-1 text-gray-300 hover:text-red-500 transition-colors opacity-0 group-hover:opacity-100 flex-shrink-0"
          title="Delete template"
        >
          <FiTrash2 size={13} />
        </button>
      )}
    </div>
  );
}
