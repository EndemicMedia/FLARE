/**
 * FLARE Workflow Zustand Store
 *
 * Central state management for the visual workflow builder.
 * Manages nodes, edges, execution state, and workflow operations.
 */

import { create } from 'zustand';
import { devtools } from 'zustand/middleware';
import { applyNodeChanges, applyEdgeChanges, type OnNodesChange, type OnEdgesChange, type NodeChange, type EdgeChange } from 'reactflow';
import type { FlareNode, NodeData, NodeStatus } from '../types/nodes';
import type { FlareEdge } from '../types/edges';
import type { ExecutionState, NodeExecutionStatus } from '../types/workflow';
import type { RunDetails, RunWait } from '../types/run';
import { modelNodesOf } from '../utils/graphToFlare';
import { updateURLWithWorkflow, saveToFile, loadFromFile, type WorkflowData } from '../utils/workflowPersistence';
import { cancelNode, cancelRun } from '../utils/runController';
import { releaseImageUrls } from '../utils/imageUrls';

const HISTORY_LIMIT = 50;
/** Edits of the same field closer together than this are one undo step. */
const COALESCE_MS = 1000;
/** Node data written by a run or by display toggles: not part of undo. */
const NOT_UNDOABLE = new Set(['status', 'error', 'result', 'results', 'content', 'imageUrl', 'warning', 'displayMode', 'report', 'details', 'imageUrls', 'ranCommand']);
let lastEdit = { key: '', at: 0 };

/**
 * History state for undo/redo
 */
interface HistoryState {
  nodes: FlareNode[];
  edges: FlareEdge[];
}

/** Model calls of the current run: `total` is an upper bound. */
export interface RunProgress {
  done: number;
  total: number;
  waiting?: RunWait[];
}

export type RunSummary = Pick<RunDetails, 'status' | 'calls' | 'tokens' | 'durationMs'>;

/**
 * Store state interface
 */
interface FlareWorkflowState {
  // ===== State =====
  nodes: FlareNode[];
  edges: FlareEdge[];
  selectedNodeId: string | null;
  executionState: ExecutionState;
  executionProgress: Record<string, NodeExecutionStatus>;
  compiledFlare: string | null;
  /** Text typed into the Syntax pane and not yet applied to the graph. */
  syntaxDraft: string | null;
  setSyntaxDraft: (draft: string | null) => void;

  /** Something the last load left out or changed, until dismissed. */
  loadNotice: string | null;
  dismissLoadNotice: () => void;
  /** Delete the selected nodes and connections as one undo step. Returns whether there were any. */
  removeSelected: () => boolean;
  /** Add a node together with the connections that come with it, as one undo step. */
  addConnected: (nodes: FlareNode[], edges: FlareEdge[]) => void;

  /** Bumped when a whole graph replaces another, so that the view can refit. */
  graphEpoch: number;
  runProgress: RunProgress | null;
  runSummary: RunSummary | null;
  setRunReport: (report: { progress?: RunProgress | null; summary?: RunSummary | null }) => void;

  /** The command's temperature, set in one place; undefined leaves it out of the command. */
  setCommandTemperature: (inputId: string, temperature: number | undefined) => void;

  /** A second copy of a node with the same connections: ask a model again, or repeat a step. */
  duplicateModelNode: (nodeId: string) => void;

  // ===== History =====
  history: {
    past: HistoryState[];
    future: HistoryState[];
  };

  // ===== Node CRUD Operations =====
  onNodesChange: OnNodesChange;

  /**
   * Add a new node to the workflow
   */
  addNode: (node: Omit<FlareNode, 'id'> | FlareNode) => void;

  /**
   * Update an existing node's data
   */
  updateNode: (nodeId: string, updates: Partial<NodeData>) => void;

  /**
   * Remove a node and its connected edges
   */
  removeNode: (nodeId: string) => void;

  /**
   * Replace all nodes (used for workflow loading)
   */
  setNodes: (nodes: FlareNode[]) => void;

  /**
   * Get a node by ID
   */
  getNode: (nodeId: string) => FlareNode | undefined;

  // ===== Edge CRUD Operations =====
  onEdgesChange: OnEdgesChange;

  /**
   * Add a new edge between nodes
   */
  addEdge: (edge: Omit<FlareEdge, 'id'> | FlareEdge) => void;

  /**
   * Remove an edge
   */
  removeEdge: (edgeId: string) => void;

  /**
   * Replace all edges (used for workflow loading)
   */
  setEdges: (edges: FlareEdge[]) => void;

  /**
   * Check if an edge exists between two nodes
   */
  hasEdge: (sourceId: string, targetId: string) => boolean;

  // ===== Selection Management =====
  /**
   * Set the currently selected node
   */
  setSelectedNode: (nodeId: string | null) => void;

  /**
   * Get the currently selected node
   */
  getSelectedNode: () => FlareNode | undefined;

  // ===== Execution Management =====
  /**
   * Set the overall execution state
   */
  setExecutionState: (state: ExecutionState) => void;

  /**
   * Update a specific node's execution status
   */
  setNodeStatus: (
    nodeId: string,
    status: NodeStatus,
    result?: unknown,
    error?: string
  ) => void;

  /**
   * Reset execution state for all nodes
   */
  resetExecution: () => void;

  /**
   * Get execution status for a node
   */
  getNodeExecutionStatus: (nodeId: string) => NodeExecutionStatus | undefined;

  // ===== Workflow Management =====
  /**
   * Set the compiled FLARE command
   */
  setCompiledFlare: (command: string | null) => void;

  /**
   * Clear the entire workflow
   */
  clear: () => void;

  /**
   * Get workflow statistics
   */
  getWorkflowStats: () => {
    nodeCount: number;
    edgeCount: number;
    nodesByType: Record<string, number>;
  };

  // ===== Save/Load =====
  /**
   * Save workflow to file
   */
  saveWorkflowToFile: (filename?: string) => void;

  /**
   * Load workflow from file
   */
  loadWorkflowFromFile: (file: File) => Promise<void>;

  /**
   * Load workflow from data
   */
  loadWorkflow: (data: WorkflowData) => void;

  /**
   * Sync workflow to URL hash
   */
  syncToURL: () => void;

  // ===== History/Undo/Redo =====
  /** Remember the current graph as an undo step. */
  recordHistory: () => void;

  /** Replace the whole graph as one undoable step. */
  applyGraph: (nodes: FlareNode[], edges: FlareEdge[]) => void;

  /**
   * Undo last change
   */
  undo: () => void;

  /**
   * Redo last undone change
   */
  redo: () => void;

  /**
   * Check if undo is available
   */
  canUndo: () => boolean;

  /**
   * Check if redo is available
   */
  canRedo: () => boolean;
}

/**
 * Generate a unique ID for nodes/edges
 */
function generateId(prefix: 'node' | 'edge'): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
}

/**
 * Main Zustand store
 */
export const useFlareWorkflowStore = create<FlareWorkflowState>()(
  devtools(
    (set, get) => ({
      // ===== Initial State =====
      nodes: [],
      edges: [],
      selectedNodeId: null,
      executionState: 'idle',
      executionProgress: {},
      compiledFlare: null,
      syntaxDraft: null,
      setSyntaxDraft: (syntaxDraft) => set({ syntaxDraft }, false, 'setSyntaxDraft'),
      graphEpoch: 0,
      loadNotice: null,
      dismissLoadNotice: () => set({ loadNotice: null }, false, 'dismissLoadNotice'),
      removeSelected: () => {
        const { nodes, edges } = get();
        const gone = new Set(nodes.filter((n) => n.selected).map((n) => n.id));
        const kept = edges.filter((e) => !e.selected && !gone.has(e.source) && !gone.has(e.target));
        if (gone.size === 0 && kept.length === edges.length) return false;
        gone.forEach(cancelNode);
        get().recordHistory();
        set({ nodes: nodes.filter((n) => !gone.has(n.id)), edges: kept }, false, 'removeSelected');
        return true;
      },
      addConnected: (nodes, edges) => {
        get().recordHistory();
        set({ nodes, edges }, false, 'addConnected');
      },
      runProgress: null,
      runSummary: null,
      setRunReport: ({ progress, summary }) =>
        set(
          {
            ...(progress === undefined ? {} : { runProgress: progress }),
            ...(summary === undefined ? {} : { runSummary: summary }),
          },
          false,
          'setRunReport'
        ),

      setCommandTemperature: (inputId, temperature) => {
        const { nodes, edges } = get();
        // Temperatures of old workflows on Model Query nodes give way to this one.
        const legacy = new Set(
          modelNodesOf(nodes, edges, inputId)
            .filter((n) => (n.data as { temperature?: number }).temperature !== undefined)
            .map((n) => n.id)
        );
        const key = `${inputId}:temperature`;
        const now = Date.now();
        if (key !== lastEdit.key || now - lastEdit.at > COALESCE_MS) get().recordHistory();
        lastEdit = { key, at: now };
        set(
          (state) => ({
            nodes: state.nodes.map((n) => {
              if (n.id !== inputId && !legacy.has(n.id)) return n;
              const data = { ...n.data } as Record<string, unknown>;
              if (n.id === inputId && temperature !== undefined) data.temperature = temperature;
              else delete data.temperature;
              return { ...n, data: data as unknown as NodeData };
            }),
          }),
          false,
          'setCommandTemperature'
        );
      },

      duplicateModelNode: (nodeId) => {
        const { nodes, edges } = get();
        const original = nodes.find((n) => n.id === nodeId);
        if (!original || original.type !== 'modelQuery') return;
        get().recordHistory();
        const id = generateId('node');
        const data = { ...original.data } as Record<string, unknown>;
        for (const key of ['status', 'error', 'result', 'results', 'report']) delete data[key];
        const bottom = Math.max(
          ...nodes.filter((n) => Math.abs(n.position.x - original.position.x) < 300).map((n) => n.position.y + (n.height ?? 190))
        );
        const copy = {
          ...original,
          id,
          selected: false,
          position: { x: original.position.x, y: bottom + 40 },
          data: data as unknown as NodeData,
        };
        const inputCounts = new Map<string, number>();
        const copied = edges
          .filter((e) => e.source === nodeId || e.target === nodeId)
          .map((e) => {
            const edge = { ...e, id: generateId('edge'), selected: false };
            if (e.target === nodeId) return { ...edge, target: id };
            const target = nodes.find((n) => n.id === e.target);
            if (target?.type !== 'postProcessing') return { ...edge, source: id };
            // Each answer gets an input of its own.
            const used = new Set(edges.filter((o) => o.target === target.id).map((o) => o.targetHandle));
            let index = 0;
            while (used.has(`input-${index}`)) index++;
            inputCounts.set(target.id, index + 1);
            return { ...edge, source: id, targetHandle: `input-${index}` };
          });
        set(
          {
            nodes: [
              ...nodes.map((n) => {
                const needed = inputCounts.get(n.id);
                const current = (n.data as { inputCount?: number }).inputCount ?? 2;
                return needed && needed > current ? { ...n, data: { ...n.data, inputCount: needed } } : n;
              }),
              copy,
            ],
            edges: [...edges, ...copied],
          },
          false,
          'duplicateModelNode'
        );
      },
      history: {
        past: [],
        future: [],
      },

      // ===== Node CRUD =====
      onNodesChange: (changes: NodeChange[]) => {
        set({
          nodes: applyNodeChanges(changes, get().nodes) as FlareNode[],
        }, false, 'onNodesChange');
      },

      addNode: (node) => {
        const newNode: FlareNode = {
          ...node,
          id: ('id' in node && node.id) || generateId('node'),
        };

        get().recordHistory();

        set(
          (state) => ({
            nodes: [...state.nodes, newNode],
          }),
          false,
          'addNode'
        );
      },

      updateNode: (nodeId, updates) => {
        const before = get().getNode(nodeId)?.data as unknown as Record<string, unknown> | undefined;
        const keys = Object.entries(updates)
          .filter(([k, value]) => !NOT_UNDOABLE.has(k) && before && before[k] !== value)
          .map(([k]) => k);
        if (keys.length > 0) {
          const key = `${nodeId}:${keys.join()}`;
          const now = Date.now();
          if (key !== lastEdit.key || now - lastEdit.at > COALESCE_MS) get().recordHistory();
          lastEdit = { key, at: now };
        }
        set(
          (state) => ({
            nodes: state.nodes.map((n) =>
              n.id === nodeId ? { ...n, data: { ...n.data, ...updates } } : n
            ),
          }),
          false,
          'updateNode'
        );
      },

      removeNode: (nodeId) => {
        cancelNode(nodeId);
        get().recordHistory();

        set(
          (state) => ({
            nodes: state.nodes.filter((n) => n.id !== nodeId),
            edges: state.edges.filter(
              (e) => e.source !== nodeId && e.target !== nodeId
            ),
            selectedNodeId:
              state.selectedNodeId === nodeId ? null : state.selectedNodeId,
            executionProgress: Object.fromEntries(
              Object.entries(state.executionProgress).filter(
                ([id]) => id !== nodeId
              )
            ),
          }),
          false,
          'removeNode'
        );
      },

      setNodes: (nodes) => {
        set({ nodes }, false, 'setNodes');
      },

      getNode: (nodeId) => {
        return get().nodes.find((n) => n.id === nodeId);
      },

      // ===== Edge CRUD =====
      onEdgesChange: (changes: EdgeChange[]) => {
        set({
          edges: applyEdgeChanges(changes, get().edges) as FlareEdge[],
        }, false, 'onEdgesChange');
      },

      addEdge: (edge) => {
        const newEdge: FlareEdge = {
          ...edge,
          id: ('id' in edge && edge.id) || generateId('edge'),
        };

        get().recordHistory();

        set(
          (state) => ({
            edges: [...state.edges, newEdge],
          }),
          false,
          'addEdge'
        );
      },

      removeEdge: (edgeId) => {
        get().recordHistory();

        set(
          (state) => ({
            edges: state.edges.filter((e) => e.id !== edgeId),
          }),
          false,
          'removeEdge'
        );
      },

      setEdges: (edges) => {
        set({ edges }, false, 'setEdges');
      },

      hasEdge: (sourceId, targetId) => {
        return get().edges.some(
          (e) => e.source === sourceId && e.target === targetId
        );
      },

      // ===== Selection =====
      setSelectedNode: (nodeId) => {
        set({ selectedNodeId: nodeId }, false, 'setSelectedNode');
      },

      getSelectedNode: () => {
        const { selectedNodeId, nodes } = get();
        if (!selectedNodeId) return undefined;
        return nodes.find((n) => n.id === selectedNodeId);
      },

      // ===== Execution =====
      setExecutionState: (executionState) => {
        set({ executionState }, false, 'setExecutionState');
      },

      setNodeStatus: (nodeId, status, result, error) => {
        set(
          (state) => ({
            nodes: state.nodes.map((n) =>
              n.id === nodeId
                ? { ...n, data: { ...n.data, status, error } }
                : n
            ),
            executionProgress: {
              ...state.executionProgress,
              [nodeId]: {
                status: status as NodeExecutionStatus['status'],
                result,
                error,
                timestamp: Date.now(),
              },
            },
          }),
          false,
          'setNodeStatus'
        );
      },

      resetExecution: () => {
        set(
          (state) => ({
            executionState: 'idle',
            executionProgress: {},
            compiledFlare: null,
            runProgress: null,
            runSummary: null,
            nodes: state.nodes.map((n) => ({
              ...n,
              data: { ...n.data, status: 'idle', error: undefined },
            })),
          }),
          false,
          'resetExecution'
        );
      },

      getNodeExecutionStatus: (nodeId) => {
        return get().executionProgress[nodeId];
      },

      // ===== Workflow Management =====
      setCompiledFlare: (command) => {
        set({ compiledFlare: command }, false, 'setCompiledFlare');
      },

      clear: () => {
        cancelRun();
        lastEdit = { key: '', at: 0 };
        set(
          {
            nodes: [],
            edges: [],
            selectedNodeId: null,
            executionState: 'idle',
            executionProgress: {},
            compiledFlare: null,
            syntaxDraft: null,
            runProgress: null,
            runSummary: null,
            history: { past: [], future: [] },
          },
          false,
          'clear'
        );
        releaseImageUrls([]);
      },

      getWorkflowStats: () => {
        const { nodes, edges } = get();

        const nodesByType = nodes.reduce(
          (acc, node) => {
            acc[node.type] = (acc[node.type] || 0) + 1;
            return acc;
          },
          {} as Record<string, number>
        );

        return {
          nodeCount: nodes.length,
          edgeCount: edges.length,
          nodesByType,
        };
      },

      // ===== Save/Load =====
      saveWorkflowToFile: (filename = 'workflow.json') => {
        const { nodes, edges } = get();
        saveToFile(nodes, edges, filename);
      },

      loadWorkflowFromFile: async (file: File) => {
        try {
          const data = await loadFromFile(file);
          get().loadWorkflow(data);
        } catch (error) {
          console.error('Failed to load workflow:', error);
          throw error;
        }
      },

      loadWorkflow: (data: WorkflowData) => {
        cancelRun();
        // Loading over an existing graph can be undone.
        if (get().nodes.length > 0) get().recordHistory();
        lastEdit = { key: '', at: 0 };
        set(
          {
            nodes: data.nodes,
            edges: data.edges,
            selectedNodeId: null,
            executionState: 'idle',
            executionProgress: {},
            syntaxDraft: null,
            runProgress: null,
            runSummary: null,
            loadNotice: data.notice ?? null,
            graphEpoch: get().graphEpoch + 1,
          },
          false,
          'loadWorkflow'
        );
        // The URL is synced by useWorkflowSync after the graph has rendered.
      },

      syncToURL: () => {
        const { nodes, edges } = get();
        updateURLWithWorkflow(nodes, edges);
      },

      // ===== History/Undo/Redo =====
      recordHistory: () => {
        const { nodes, edges, history } = get();
        lastEdit = { key: '', at: 0 };
        set(
          { history: { past: [...history.past, { nodes, edges }].slice(-HISTORY_LIMIT), future: [] } },
          false,
          'recordHistory'
        );
      },

      applyGraph: (nodes, edges) => {
        get().recordHistory();
        set({ nodes, edges, graphEpoch: get().graphEpoch + 1 }, false, 'applyGraph');
      },

      undo: () => {
        lastEdit = { key: '', at: 0 };
        const { history, nodes, edges } = get();
        if (history.past.length === 0) return;

        const previous = history.past[history.past.length - 1];
        const newPast = history.past.slice(0, -1);

        set(
          {
            nodes: previous.nodes,
            edges: previous.edges,
            history: {
              past: newPast,
              future: [{ nodes, edges }, ...history.future],
            },
          },
          false,
          'undo'
        );
      },

      redo: () => {
        const { history, nodes, edges } = get();
        if (history.future.length === 0) return;

        const next = history.future[0];
        const newFuture = history.future.slice(1);

        set(
          {
            nodes: next.nodes,
            edges: next.edges,
            history: {
              past: [...history.past, { nodes, edges }],
              future: newFuture,
            },
          },
          false,
          'redo'
        );
      },

      canUndo: () => {
        return get().history.past.length > 0;
      },

      canRedo: () => {
        return get().history.future.length > 0;
      },
    }),
    { name: 'FlareWorkflowStore' }
  )
);
