/**
 * Keyboard Shortcuts Hook
 * 
 * Provides global keyboard shortcuts for the workflow builder.
 * Based on UX documentation specifications.
 */

import { useEffect, useCallback } from 'react';
import { useFlareWorkflowStore } from '../store/flareWorkflowStore';
import { logger } from '../utils/logger';
import { cancelRun } from '../utils/runController';

interface KeyboardShortcutsOptions {
    onExecute?: () => void;
    onSave?: () => void;
    onUndo?: () => void;
    onRedo?: () => void;
}

export function useKeyboardShortcuts(options: KeyboardShortcutsOptions = {}) {
    const nodes = useFlareWorkflowStore((state) => state.nodes);
    const removeSelected = useFlareWorkflowStore((state) => state.removeSelected);
    const setNodes = useFlareWorkflowStore((state) => state.setNodes);
    const resetExecution = useFlareWorkflowStore((state) => state.resetExecution);
    const undo = useFlareWorkflowStore((state) => state.undo);
    const redo = useFlareWorkflowStore((state) => state.redo);
    const canUndo = useFlareWorkflowStore((state) => state.canUndo);
    const canRedo = useFlareWorkflowStore((state) => state.canRedo);

    const handleKeyDown = useCallback((event: KeyboardEvent) => {
        // Don't trigger shortcuts when typing in input fields
        const target = event.target as HTMLElement;
        const isMeta = event.metaKey || event.ctrlKey;
        const lowerKey = event.key.toLowerCase();

        // A modal dialog handles its own keys, wherever the focus is: nothing behind
        // it may be deleted or cancelled.
        if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;

        // So does an open popup (model list, connect menu): Escape closes only it,
        // and a key pressed in it must not delete the selected node.
        const popup = '.model-dropdown-menu, .handle-context-menu';
        if (lowerKey === 'escape' && document.querySelector(popup)) return;
        if (!isMeta && target.closest?.(popup)) return;

        if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT') {
            // While typing only run and save apply, plus undo and redo in node
            // fields, which live in the graph. Other fields keep the browser's own.
            // The model search box sits in a node but is not part of the graph.
            const undoKey =
                (lowerKey === 'z' || lowerKey === 'y') &&
                target.closest('.flare-node') !== null &&
                target.closest('.model-dropdown-menu') === null;
            if (!isMeta || !(lowerKey === 'e' || lowerKey === 's' || undoKey)) return;
        }

        // Delete selected node or edge: Delete or Backspace
        if (lowerKey === 'delete' || lowerKey === 'backspace') {
            // Only prevent default if we actually deleted something? 
            // Better to prevent default to avoid navigation
            event.preventDefault();

            if (removeSelected()) logger.debug('Keyboard: Deleted the selection');
        }

        // Select all nodes, rather than the text of the whole page: Ctrl/Cmd + A
        if (isMeta && lowerKey === 'a') {
            event.preventDefault();
            setNodes(nodes.map((n) => ({ ...n, selected: true })));
        }

        // Execute workflow: Ctrl/Cmd + E
        if (isMeta && lowerKey === 'e') {
            event.preventDefault();
            options.onExecute?.();
            logger.debug('Keyboard: Execute workflow');
        }

        // Save workflow: Ctrl/Cmd + S
        if (isMeta && lowerKey === 's') {
            event.preventDefault();
            options.onSave?.();
            logger.debug('Keyboard: Save workflow');
        }

        // Undo: Ctrl/Cmd + Z (Strictly no shift)
        if (isMeta && lowerKey === 'z' && !event.shiftKey) {
            event.preventDefault();
            if (canUndo()) {
                undo();
                logger.debug('Keyboard: Undo');
            }
        }

        // Redo: Ctrl/Cmd + Shift + Z OR Ctrl/Cmd + Y
        // Note: lowerKey 'z' covers 'Z' that is produced when Shift is held
        if ((isMeta && event.shiftKey && lowerKey === 'z') || (isMeta && lowerKey === 'y')) {
            event.preventDefault();
            if (canRedo()) {
                redo();
                logger.debug('Keyboard: Redo');
            }
        }

        // Reset execution: Escape
        if (lowerKey === 'escape') {
            event.preventDefault();
            cancelRun();
            resetExecution();
            logger.debug('Keyboard: Cancel and reset execution');
        }
    }, [nodes, removeSelected, setNodes, resetExecution, undo, redo, canUndo, canRedo, options]);

    useEffect(() => {
        // Capture: popups close themselves on the same key, and must still be seen here.
        window.addEventListener('keydown', handleKeyDown, true);
        return () => window.removeEventListener('keydown', handleKeyDown, true);
    }, [handleKeyDown]);
}
