/**
 * Restores the workflow on load (share link, then autosave, then demo) and
 * keeps the URL hash and the autosave up to date.
 *
 * A link to someone else's workflow must not replace the user's own: the
 * autosave is left alone until the linked one is edited, and the user's own is
 * kept among their templates.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useFlareWorkflowStore } from '../store/flareWorkflowStore';
import {
  saveToLocalStorage,
  loadFromLocalStorage,
  loadWorkflowFromURL,
  encodeWorkflowToURL,
  type WorkflowData,
} from '../utils/workflowPersistence';
import { stripRuntimeState } from '../utils/sanitizeWorkflow';
import { readTemplates, writeTemplates } from '../utils/templates';
import { demoWorkflow } from '../constants/demoWorkflow';
import type { FlareNode } from '../types/nodes';
import type { FlareEdge } from '../types/edges';

const SYNC_DELAY_MS = 500;
const PREVIOUS_ID = 'tpl-before-link';

/** What makes two graphs the same workflow. */
const definition = (nodes: FlareNode[], edges: FlareEdge[]) =>
  JSON.stringify([stripRuntimeState(nodes), edges.map((e) => [e.source, e.target, e.targetHandle ?? null])]);

function keepAsTemplate(workflow: WorkflowData): void {
  writeTemplates([
    ...readTemplates().filter((t) => t.id !== PREVIOUS_ID),
    { id: PREVIOUS_ID, name: 'Before the shared link', savedAt: new Date().toISOString(), workflow },
  ]);
}

/** Read once, before anything can rewrite the hash or the autosave. */
function readStart() {
  const hasLink = window.location.hash.startsWith('#workflow=');
  const data = loadWorkflowFromURL();
  const saved = data ? loadFromLocalStorage() : null;
  // A reload of one's own work carries the same graph in the hash and the autosave.
  const previous =
    data && saved && saved.nodes.length > 0 && definition(saved.nodes, saved.edges) !== definition(data.nodes, data.edges)
      ? saved
      : null;
  return { hasLink, data, previous };
}

export function useWorkflowSync() {
  const nodes = useFlareWorkflowStore((state) => state.nodes);
  const edges = useFlareWorkflowStore((state) => state.edges);
  const syncToURL = useFlareWorkflowStore((state) => state.syncToURL);
  const loadWorkflow = useFlareWorkflowStore((state) => state.loadWorkflow);
  const [ready, setReady] = useState(false);
  const [shared] = useState(readStart);
  const [previous, setPrevious] = useState(shared.previous);
  const keepSaved = useRef(shared.previous !== null);
  const loadError =
    shared.hasLink && !shared.data ? 'The shared link could not be read. Your last workflow was loaded instead.' : null;

  useEffect(() => {
    if (shared.data) {
      if (shared.previous) keepAsTemplate(shared.previous);
      loadWorkflow(shared.data);
    } else if (useFlareWorkflowStore.getState().nodes.length === 0) {
      const saved = loadFromLocalStorage();
      loadWorkflow(saved && saved.nodes.length > 0 ? saved : demoWorkflow());
    }
    setReady(true);
  }, [loadWorkflow, shared]);

  useEffect(() => {
    if (!ready) return;
    const timer = setTimeout(() => {
      syncToURL();
      if (keepSaved.current && shared.data) {
        if (definition(nodes, edges) === definition(shared.data.nodes, shared.data.edges)) return;
        keepSaved.current = false;
      }
      saveToLocalStorage(nodes, edges);
    }, SYNC_DELAY_MS);
    return () => clearTimeout(timer);
  }, [ready, nodes, edges, syncToURL, shared]);

  /** Put the workflow into the URL hash and return the shareable URL. */
  const shareWorkflow = useCallback((): string => {
    window.history.replaceState(null, '', encodeWorkflowToURL(nodes, edges));
    return window.location.href;
  }, [nodes, edges]);

  const restorePrevious = useCallback(() => {
    if (previous) loadWorkflow(previous);
    setPrevious(null);
  }, [previous, loadWorkflow]);
  const dismissPrevious = useCallback(() => setPrevious(null), []);

  return { shareWorkflow, loadError, previous, restorePrevious, dismissPrevious };
}
