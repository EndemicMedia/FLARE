/**
 * Restores the workflow on load (share link, then autosave, then demo) and
 * keeps the URL hash and the autosave up to date.
 */
import { useCallback, useEffect, useState } from 'react';
import { useFlareWorkflowStore } from '../store/flareWorkflowStore';
import {
  saveToLocalStorage,
  loadFromLocalStorage,
  loadWorkflowFromURL,
  encodeWorkflowToURL,
} from '../utils/workflowPersistence';
import { demoWorkflow } from '../constants/demoWorkflow';

const SYNC_DELAY_MS = 500;

export function useWorkflowSync() {
  const nodes = useFlareWorkflowStore((state) => state.nodes);
  const edges = useFlareWorkflowStore((state) => state.edges);
  const syncToURL = useFlareWorkflowStore((state) => state.syncToURL);
  const loadWorkflow = useFlareWorkflowStore((state) => state.loadWorkflow);
  const [ready, setReady] = useState(false);
  // Read once, before anything can rewrite the hash.
  const [shared] = useState(() => ({
    hasLink: window.location.hash.startsWith('#workflow='),
    data: loadWorkflowFromURL(),
  }));
  const loadError =
    shared.hasLink && !shared.data ? 'The shared link could not be read. Your last workflow was loaded instead.' : null;

  useEffect(() => {
    if (shared.data) {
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
      saveToLocalStorage(nodes, edges);
    }, SYNC_DELAY_MS);
    return () => clearTimeout(timer);
  }, [ready, nodes, edges, syncToURL]);

  /** Put the workflow into the URL hash and return the shareable URL. */
  const shareWorkflow = useCallback((): string => {
    window.history.replaceState(null, '', encodeWorkflowToURL(nodes, edges));
    return window.location.href;
  }, [nodes, edges]);

  return { shareWorkflow, loadError };
}
