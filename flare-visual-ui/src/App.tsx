import { useState, useCallback, useEffect, useRef } from 'react';
import ReactFlow, {
  MiniMap,
  Controls,
  Background,
  BackgroundVariant,
  type Connection,
  type Edge,
  type Node,
  type NodeTypes,
  type ReactFlowInstance,
} from 'reactflow';
import 'reactflow/dist/style.css';
import { FiCode, FiSettings, FiGrid, FiSave, FiFolder, FiLink, FiPlay, FiLoader, FiCheck, FiX } from 'react-icons/fi';
import { CommandDock } from './components/CommandDock';
import { TextInputNode } from './components/nodes/TextInputNode';
import { ModelQueryNode } from './components/nodes/ModelQueryNode';
import { ParameterNode } from './components/nodes/ParameterNode';
import { PostProcessingNode } from './components/nodes/PostProcessingNode';
import { OutputNode } from './components/nodes/OutputNode';
import { ImageGenerationNode } from './components/nodes/ImageGenerationNode';
import { logger } from './utils/logger';
import { CustomEdge } from './components/edges/CustomEdge';
import { SyntaxView } from './components/SyntaxView';
import { SettingsModal } from './components/SettingsModal';
import { ThemeToggle } from './components/ThemeToggle';
import { HandleContextMenu } from './components/HandleContextMenu';
import { HandleContextMenuContext } from './contexts/HandleContextMenuContext';
import { TemplateManager } from './components/TemplateManager';
import { useFlareWorkflowStore } from './store/flareWorkflowStore';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts';
import { useWorkflowSync } from './hooks/useWorkflowSync';
import { runWorkflow } from './utils/runWorkflow';
import { cancelRun } from './utils/runController';
import { getLayoutedElements } from './utils/autoLayout';
import { connectNewNode } from './utils/connections';
import { useKeepVisible } from './hooks/useKeepVisible';
import { validateConnection } from './utils/connectionValidator';
import { freePosition } from './utils/freePosition';
import { stripRuntimeState } from './utils/sanitizeWorkflow';
import { ExecutionMonitor } from './components/ExecutionMonitor';
import type { FlareNode, OutputNodeData } from './types/nodes';
import { DEFAULT_IMAGE_MODEL } from './engine/imageGeneration';
import { CallEstimate } from './components/CallEstimate';
import { useRunEstimate } from './hooks/useRunEstimate';

// Cast helpers: ReactFlow callbacks hand back raw Node objects, but the store
// works with FlareNode (Node narrowed to our NodeType/NodeData unions).
const asFlareNode = (node: Node): FlareNode => node as FlareNode;

// Register custom node types
const nodeTypes: NodeTypes = {
  textInput: TextInputNode,
  modelQuery: ModelQueryNode,
  parameter: ParameterNode,
  postProcessing: PostProcessingNode,
  output: OutputNode,
  imageGeneration: ImageGenerationNode,
};

/** The colour of a node's kind, as in the toolbar and the command text. */
const MINIMAP_COLORS: Record<string, string> = {
  textInput: 'var(--k-prompt)',
  modelQuery: 'var(--k-model)',
  parameter: 'var(--k-param)',
  postProcessing: 'var(--k-op)',
  output: 'var(--k-out)',
  imageGeneration: 'var(--k-image)',
};
const minimapColor = (node: Node) => MINIMAP_COLORS[node.type ?? ''] ?? 'var(--line-strong)';

const narrowCanvas = () => (document.querySelector('.reactflow-canvas')?.clientWidth || Infinity) < 600;

const isOver = (state: string) => state === 'completed' || state === 'error';
/** How long after a run a node may still grow (math, images) and be framed again. */
const SETTLE_MS = 3000;

/** Fit the graph to the canvas. A phone cannot show it readably: there, the result or the prompt. */
function frameGraph(flow: ReactFlowInstance | null): void {
  const { nodes, executionState } = useFlareWorkflowStore.getState();
  const outputs = nodes.filter((n) => n.type === 'output');
  const result = isOver(executionState)
    ? (outputs.find((n) => {
        const data = n.data as OutputNodeData;
        return data.content || data.imageUrl;
      }) ??
      nodes.find((n) => n.data.error) ??
      outputs[0])
    : undefined;
  const focus = result ?? nodes.find((n) => n.type === 'textInput');
  if (narrowCanvas() && focus) flow?.fitView({ nodes: [{ id: focus.id }], duration: 300, padding: 0.08, maxZoom: 1 });
  else flow?.fitView({ duration: 300, padding: 0.15, maxZoom: 1.2 });
}

// Register custom edge types
const edgeTypes = {
  default: CustomEdge,
};

/** What a run depends on: the definition of the graph, not positions or results. */
function graphSignature(): string {
  const { nodes, edges, syntaxDraft } = useFlareWorkflowStore.getState();
  return JSON.stringify([
    stripRuntimeState(nodes).map(({ id, data }) => [id, { ...data, content: undefined, displayMode: undefined }]),
    edges.map((e) => [e.source, e.target, e.targetHandle]),
    syntaxDraft,
  ]);
}

function App() {
  const {
    nodes, edges,
    onNodesChange, onEdgesChange,
    applyGraph, recordHistory,
    addConnected, addEdge: storeAddEdge,
    loadNotice, dismissLoadNotice,
    executionState,
    saveWorkflowToFile, loadWorkflowFromFile, graphEpoch
  } = useFlareWorkflowStore();
  const { estimate, maxCalls, over } = useRunEstimate();

  // Auto-sync workflow to URL and localStorage
  const { shareWorkflow, loadError, previous, restorePrevious, dismissPrevious } = useWorkflowSync();
  const [linkErrorSeen, setLinkErrorSeen] = useState(false);
  const linkError = linkErrorSeen ? null : loadError;

  const [showSyntax, setShowSyntax] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showCopied, setShowCopied] = useState(false);
  const [validationMessage, setValidationMessage] = useState<string | null>(null);
  // A run error is shown until dismissed or until the graph it is about changes.
  const [failure, setFailure] = useState<{ message: string; graph: string } | null>(null);
  // Dropped for good, so that undoing the change does not bring it back.
  if (failure && failure.graph !== graphSignature()) setFailure(null);
  const runError = failure?.message ?? null;
  const setRunError = (message: string | null) =>
    setFailure(message === null ? null : { message, graph: graphSignature() });
  const validationTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    sourceNodeId: string;
    sourceHandle: string;
    handleType: 'source' | 'target';
    position: { x: number; y: number };
  } | null>(null);

  // ReactFlow instance — captured on init so we can auto-fit the view.
  const reactFlowInstance = useRef<ReactFlowInstance | null>(null);

  useKeepVisible(reactFlowInstance);

  // Show the whole graph whenever a node is added or removed, or a graph is replaced.
  useEffect(() => {
    const id = window.setTimeout(() => frameGraph(reactFlowInstance.current), 50);
    return () => window.clearTimeout(id);
  }, [nodes.length, showSyntax, graphEpoch]);

  // A wide canvas stays where the user put it after a run; a phone moves to the result,
  // and again if that changes size as it settles.
  const heights = nodes.map((n) => n.height ?? 0).join();
  const endedAt = useRef(0);
  useEffect(() => {
    endedAt.current = isOver(executionState) ? Date.now() : 0;
  }, [executionState]);
  useEffect(() => {
    if (!isOver(executionState) || Date.now() - endedAt.current > SETTLE_MS || !narrowCanvas()) return;
    const id = window.setTimeout(() => frameGraph(reactFlowInstance.current), 50);
    return () => window.clearTimeout(id);
  }, [executionState, heights]);

  const onConnect = useCallback(
    (params: Connection | Edge) => storeAddEdge(params as Edge),
    [storeAddEdge]
  );

  /** Add a node, wired up when there is only one way to do it. */
  const addNode = (node: FlareNode) => {
    const next = connectNewNode(node, nodes, edges);
    addConnected(next.nodes, next.edges);
  };

  const addTextInputNode = () => {
    const newNode: Node = {
      id: `input-${Date.now()}`,
      type: 'textInput',
      position: freePosition(nodes, 20),
      data: { text: '', placeholder: 'Enter your prompt...' },
    };
    logger.debug('Adding TextInput node:', newNode);
    addNode(asFlareNode(newNode));
  };

  const addModelQueryNode = () => {
    const newNode: Node = {
      id: `model-${Date.now()}`,
      type: 'modelQuery',
      position: freePosition(nodes, 380),
      data: { models: ['auto'] },
    };
    logger.debug('Adding ModelQuery node:', newNode);
    addNode(asFlareNode(newNode));
  };

  const addOutputNode = () => {
    const newNode: Node = {
      id: `output-${Date.now()}`,
      type: 'output',
      position: freePosition(nodes, 1140),
      data: { displayMode: 'markdown' as const, content: null },
    };
    logger.debug('Adding Output node:', newNode);
    addNode(asFlareNode(newNode));
  };

  const addPostProcessingNode = () => {
    const newNode: Node = {
      id: `postproc-${Date.now()}`,
      type: 'postProcessing',
      position: freePosition(nodes, 780),
      data: { operation: 'vote' },
    };
    logger.debug('Adding PostProcessing node:', newNode);
    addNode(asFlareNode(newNode));
  };

  const addImageGenerationNode = () => {
    const newNode: Node = {
      id: `image-${Date.now()}`,
      type: 'imageGeneration',
      position: freePosition(nodes, 380),
      data: {
        model: DEFAULT_IMAGE_MODEL,
        width: 1024,
        height: 1024,
      },
    };
    logger.debug('Adding ImageGeneration node:', newNode);
    addNode(asFlareNode(newNode));
  };

  const handleRunWorkflow = async () => {
    setRunError(null);
    setRunError(await runWorkflow());
  };

  // Keyboard shortcuts (after handleRunWorkflow is defined)
  useKeyboardShortcuts({
    onExecute: handleRunWorkflow,
    onSave: () => saveWorkflowToFile(),
  });

  const handleShare = async () => {
    const url = shareWorkflow();
    try {
      await navigator.clipboard.writeText(url);
      setShowCopied(true);
      setTimeout(() => setShowCopied(false), 2000);
    } catch {
      logger.warn('Clipboard write failed, URL is in the address bar');
    }
  };

  const handleAutoLayout = () => {
    const { nodes: layoutedNodes, edges: layoutedEdges } = getLayoutedElements(nodes, edges, {
      direction: 'LR',
      nodeSpacing: 80,
      rankSpacing: 200,
    });
    applyGraph(layoutedNodes, layoutedEdges);
    window.setTimeout(() => reactFlowInstance.current?.fitView({ duration: 300, padding: 0.2 }), 50);
  };

  const isValidConnection = useCallback(
    (connection: Connection | Edge) => {
      const { isValid, message } = validateConnection(connection, nodes, edges);
      if (!isValid && message) {
        logger.debug('Invalid connection:', message);
        if (validationTimerRef.current) clearTimeout(validationTimerRef.current);
        setValidationMessage(message);
        validationTimerRef.current = setTimeout(() => setValidationMessage(null), 2500);
      }
      return isValid;
    },
    [nodes, edges]
  );

  const isRunning = executionState === 'running';

  const ADD_BUTTONS = [
    { kind: 'input', label: 'Prompt', add: addTextInputNode },
    { kind: 'model', label: 'Model', add: addModelQueryNode },
    { kind: 'post', label: 'Operation', add: addPostProcessingNode },
    { kind: 'output', label: 'Output', add: addOutputNode },
    { kind: 'image', label: 'Image', add: addImageGenerationNode },
  ];

  const openGallery = () => document.querySelector<HTMLButtonElement>('[data-gallery-button]')?.click();

  const editAsText = () => {
    setShowSyntax(true);
    window.setTimeout(() => document.querySelector<HTMLTextAreaElement>('.syntax-editor')?.focus(), 0);
  };

  return (
    <div className="app-shell">
      <header className="app-bar">
        <div className="app-brand">
          <span className="app-mark" aria-hidden="true">{'{}'}</span>
          <h1>
            FLARE <span>Visual Workflow Builder</span>
          </h1>
        </div>

        <div className="bar-middle">
          <div className="tb-group" role="group" aria-label="Add a node">
            <span className="tb-label" aria-hidden="true">Add</span>
            {ADD_BUTTONS.map(({ kind, label, add }) => (
              <button key={kind} type="button" onClick={() => add()} className={`tb-btn add ${kind}`} aria-label={`Add ${label.toLowerCase()}`} title={`Add ${label.toLowerCase()} node`}>
                {label}
              </button>
            ))}
          </div>

          <div className="tb-group" role="group" aria-label="Workflow">
            <TemplateManager />
            <button
              type="button"
              onClick={() => setShowSyntax(!showSyntax)}
              className={`tb-btn outlined ${showSyntax ? 'active' : ''}`}
              title="Toggle FLARE Syntax View"
            >
              <FiCode aria-hidden="true" />
              <span>
                <span className="sr-only">{showSyntax ? 'Hide ' : 'Show '}</span>Syntax
              </span>
            </button>
            <button type="button" onClick={handleAutoLayout} className="tb-btn file" title="Auto-arrange nodes">
              <FiGrid aria-hidden="true" /> <span className="wide-label">Auto Layout</span>
            </button>
            <input
              type="file"
              accept=".json"
              style={{ display: 'none' }}
              id="workflow-file-input"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (file) {
                  try {
                    await loadWorkflowFromFile(file);
                    logger.debug('Workflow loaded successfully');
                  } catch (error) {
                    console.error('Failed to load workflow:', error);
                    setRunError('Failed to load workflow. Please check the file format.');
                  }
                  // Allow choosing the same file again.
                  e.target.value = '';
                }
              }}
            />
            <button type="button" onClick={() => saveWorkflowToFile()} className="tb-btn file" title="Save workflow to file (Ctrl+S)">
              <FiSave aria-hidden="true" /> <span className="wide-label">Save</span>
            </button>
            <button
              type="button"
              onClick={() => document.getElementById('workflow-file-input')?.click()}
              className="tb-btn file"
              title="Load workflow from file"
            >
              <FiFolder aria-hidden="true" /> <span className="wide-label">Load</span>
            </button>
            <button type="button" onClick={handleShare} className="tb-btn file" title="Copy shareable link to clipboard">
              <FiLink aria-hidden="true" /> <span className="wide-label">{showCopied ? 'Copied!' : 'Share'}</span>
            </button>
            <ThemeToggle />
            <button type="button" onClick={() => setShowSettings(true)} className="tb-btn icon" title="Settings" aria-label="Settings">
              <FiSettings />
            </button>
          </div>
        </div>

        <div className="tb-run">
          <CallEstimate estimate={estimate} maxCalls={maxCalls} />
          <button
            type="button"
            onClick={handleRunWorkflow}
            disabled={isRunning || over}
            className="tb-btn primary"
            title={over ? 'Over the call limit' : 'Run the workflow (Ctrl+E)'}
          >
            {isRunning ? <FiLoader className="spin" aria-hidden="true" /> : <FiPlay aria-hidden="true" />}
            <span>
              {isRunning ? 'Running' : 'Run'}
              <span className="run-word">{isRunning ? '...' : ' Workflow'}</span>
            </span>
          </button>
          {isRunning && (
            <button type="button" onClick={cancelRun} className="tb-btn danger" title="Cancel the run (Escape)">
              Cancel
            </button>
          )}
        </div>
      </header>

      <SettingsModal isOpen={showSettings} onClose={() => setShowSettings(false)} />

      {/* Connection validation toast */}
      {validationMessage && (
        <div className="toast top error">{validationMessage}</div>
      )}

      {(runError || linkError) && (
        <div role="alert" className="toast bottom error">
          <span>{runError ?? linkError}</span>
          <button
            type="button"
            aria-label="Dismiss"
            onClick={() => (runError ? setRunError(null) : setLinkErrorSeen(true))}
          >
            <FiX />
          </button>
        </div>
      )}

      {(previous || loadNotice) && (
        <div className="notice-stack">
          {previous && (
            <div role="note" className="notice">
              <span>Opened a shared workflow. Your own is kept, also under Examples, My templates.</span>
              <button type="button" className="tb-btn outlined" onClick={restorePrevious}>
                Restore my workflow
              </button>
              <button type="button" aria-label="Dismiss notice" className="tb-btn icon" onClick={dismissPrevious}>
                <FiX />
              </button>
            </div>
          )}
          {loadNotice && (
            <div role="note" className="notice">
              <span>{loadNotice}</span>
              <button type="button" aria-label="Dismiss notice" className="tb-btn icon" onClick={dismissLoadNotice}>
                <FiX />
              </button>
            </div>
          )}
        </div>
      )}

      {/* Share copied toast */}
      {showCopied && (
        <div className="toast top success">
          <FiCheck aria-hidden="true" /> Link copied to clipboard!
        </div>
      )}

      <main className="workspace">
        <div className="stage">
          <div className="reactflow-canvas">
            <HandleContextMenuContext.Provider
              value={{
                openHandleContextMenu: (nodeId, handleId, handleType, position) => {
                  setContextMenu({
                    sourceNodeId: nodeId,
                    sourceHandle: handleId,
                    handleType,
                    position
                  });
                }
              }}
            >
              <ReactFlow
                nodes={nodes}
                edges={edges}
                nodeTypes={nodeTypes}
                edgeTypes={edgeTypes}
                onNodesChange={onNodesChange}
                onEdgesChange={onEdgesChange}
                onConnect={onConnect}
                // One delete path (useKeyboardShortcuts), so that every delete can be undone.
                deleteKeyCode={null}
                // Each node has its own controls: the wrapper is not one more.
                nodesFocusable={false}
                onNodeDragStart={recordHistory}
                nodeDragThreshold={2}
                onInit={(instance) => {
                  reactFlowInstance.current = instance;
                  window.setTimeout(() => frameGraph(instance), 80);
                }}
                isValidConnection={isValidConnection}
                fitView
                // Far enough out to show a whole workflow on a phone.
                minZoom={0.2}
                defaultViewport={{ x: 0, y: 0, zoom: 0.8 }}
                style={{ width: '100%', height: '100%' }}
              >
                <Controls />
                {nodes.length > 0 && (
                  <MiniMap nodeColor={minimapColor} nodeStrokeWidth={0} style={{ width: 160, height: 104 }} pannable />
                )}
                <Background variant={BackgroundVariant.Dots} gap={18} size={1.2} />
              </ReactFlow>
            </HandleContextMenuContext.Provider>
            {nodes.length === 0 && (
              <div className="empty-canvas">
                <h2>Ask several models one question</h2>
                <p>Start from a worked example, or add a prompt and the models that should answer it.</p>
                <div>
                  <button type="button" className="tb-btn primary" onClick={openGallery}>
                    Browse examples
                  </button>
                  <button type="button" className="tb-btn outlined" onClick={addTextInputNode}>
                    Add a prompt
                  </button>
                </div>
              </div>
            )}
            <ExecutionMonitor />
          </div>
          <CommandDock editing={showSyntax} onEdit={editAsText} />
        </div>
        {showSyntax && <SyntaxView onClose={() => setShowSyntax(false)} />}

        {/* Context Menu */}
        {contextMenu && (
          <HandleContextMenu
            sourceNodeId={contextMenu.sourceNodeId}
            sourceHandle={contextMenu.sourceHandle}
            handleType={contextMenu.handleType}
            position={contextMenu.position}
            nodes={nodes}
            edges={edges}
            onClose={() => setContextMenu(null)}
            onConnect={(targetNodeId, targetHandle) => {
              const newEdge: Edge = {
                id: `edge-${contextMenu.sourceNodeId}-${targetNodeId}-${Date.now()}`,
                source: contextMenu.handleType === 'source' ? contextMenu.sourceNodeId : targetNodeId,
                sourceHandle: contextMenu.handleType === 'source' ? contextMenu.sourceHandle : targetHandle,
                target: contextMenu.handleType === 'source' ? targetNodeId : contextMenu.sourceNodeId,
                targetHandle: contextMenu.handleType === 'source' ? targetHandle : contextMenu.sourceHandle
              };
              storeAddEdge(newEdge);
            }}
          />
        )}
      </main>
    </div>
  );
}

export default App;
