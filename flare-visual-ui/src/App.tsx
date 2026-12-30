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
import { FiCode, FiSettings } from 'react-icons/fi';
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
import { validateConnection } from './utils/connectionValidator';
import { freePosition } from './utils/freePosition';
import { stripRuntimeState } from './utils/sanitizeWorkflow';
import { ExecutionMonitor } from './components/ExecutionMonitor';
import type { FlareNode } from './types/nodes';
import { DEFAULT_IMAGE_MODEL } from './engine/imageGeneration';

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
    addNode, addEdge: storeAddEdge,
    executionState,
    saveWorkflowToFile, loadWorkflowFromFile
  } = useFlareWorkflowStore();

  // Auto-sync workflow to URL and localStorage
  const { shareWorkflow, loadError } = useWorkflowSync();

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

  // Auto-zoom to fit all nodes whenever a node is added or removed.
  useEffect(() => {
    if (!reactFlowInstance.current) return;
    const id = window.setTimeout(
      () => reactFlowInstance.current?.fitView({ duration: 300, padding: 0.2 }),
      50
    );
    return () => window.clearTimeout(id);
  }, [nodes.length, showSyntax]);

  const onConnect = useCallback(
    (params: Connection | Edge) => storeAddEdge(params as Edge),
    [storeAddEdge]
  );

  const addTextInputNode = () => {
    const newNode: Node = {
      id: `input-${Date.now()}`,
      type: 'textInput',
      position: freePosition(nodes, 50),
      data: { text: '', placeholder: 'Enter your prompt...' },
    };
    logger.debug('Adding TextInput node:', newNode);
    addNode(asFlareNode(newNode));
  };

  const addModelQueryNode = () => {
    const newNode: Node = {
      id: `model-${Date.now()}`,
      type: 'modelQuery',
      position: freePosition(nodes, 400),
      data: { models: ['auto'] },
    };
    logger.debug('Adding ModelQuery node:', newNode);
    addNode(asFlareNode(newNode));
  };

  const addOutputNode = () => {
    const newNode: Node = {
      id: `output-${Date.now()}`,
      type: 'output',
      position: freePosition(nodes, 850),
      data: { displayMode: 'text' as const, content: null },
    };
    logger.debug('Adding Output node:', newNode);
    addNode(asFlareNode(newNode));
  };

  const addPostProcessingNode = () => {
    const newNode: Node = {
      id: `postproc-${Date.now()}`,
      type: 'postProcessing',
      position: freePosition(nodes, 650),
      data: { operation: 'vote' },
    };
    logger.debug('Adding PostProcessing node:', newNode);
    addNode(asFlareNode(newNode));
  };

  const addImageGenerationNode = () => {
    const newNode: Node = {
      id: `image-${Date.now()}`,
      type: 'imageGeneration',
      position: freePosition(nodes, 400),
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

  return (
    <div style={{ width: '100%', height: '100vh', display: 'flex', flexDirection: 'column' }}>
      <header className="app-header">
        <div className="max-w-full mx-auto px-4 py-4">
          <h1 className="text-2xl font-bold">
            FLARE Visual Workflow Builder
          </h1>
          <p className="text-sm mt-1">
            Build AI orchestration workflows visually
          </p>
        </div>
      </header>

      {/* Toolbar */}
      <div className="bg-white dark:bg-gray-900 border-b dark:border-gray-700 px-4 py-3 flex flex-wrap items-center gap-2 [&_button]:whitespace-nowrap">
        <button
          onClick={addTextInputNode}
          className="px-4 py-2 bg-blue-600 text-white rounded hover:bg-blue-700 transition-colors text-sm font-medium"
        >
          + Text Input
        </button>
        <button
          onClick={addModelQueryNode}
          className="px-4 py-2 bg-purple-600 text-white rounded hover:bg-purple-700 transition-colors text-sm font-medium"
        >
          + Model Query
        </button>
        <button
          onClick={addPostProcessingNode}
          className="px-4 py-2 bg-pink-600 text-white rounded hover:bg-pink-700 transition-colors text-sm font-medium"
        >
          + Post-Processing
        </button>
        <button
          onClick={addOutputNode}
          className="px-4 py-2 bg-green-700 text-white rounded hover:bg-green-800 transition-colors text-sm font-medium"
        >
          + Output
        </button>
        <button
          onClick={addImageGenerationNode}
          className="px-4 py-2 bg-gradient-to-r from-purple-600 to-indigo-600 text-white rounded hover:from-purple-700 hover:to-indigo-700 transition-colors text-sm font-medium"
        >
          + Image Gen
        </button>
        <div className="toolbar-spacer"></div>

        <button
          onClick={handleAutoLayout}
          className="px-4 py-2 bg-indigo-600 text-white rounded hover:bg-indigo-700 transition-colors text-sm font-medium"
          title="Auto-arrange nodes (Dagre layout)"
        >
          ✨ Auto Layout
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

        <button
          onClick={() => saveWorkflowToFile()}
          className="px-4 py-2 bg-gray-600 text-white rounded hover:bg-gray-700 transition-colors text-sm font-medium"
          title="Save workflow to file (Ctrl+S)"
        >
          💾 Save
        </button>

        <button
          onClick={() => document.getElementById('workflow-file-input')?.click()}
          className="px-4 py-2 bg-gray-600 text-white rounded hover:bg-gray-700 transition-colors text-sm font-medium"
          title="Load workflow from file"
        >
          📂 Load
        </button>

        <TemplateManager />

        <button
          onClick={handleShare}
          className="px-4 py-2 bg-gray-600 text-white rounded hover:bg-gray-700 transition-colors text-sm font-medium"
          title="Copy shareable link to clipboard"
        >
          {showCopied ? '✓ Copied!' : '🔗 Share'}
        </button>

        <button
          onClick={() => setShowSyntax(!showSyntax)}
          className={`px-4 py-2 border rounded font-medium text-sm flex items-center gap-2 transition-colors btn-icon ${showSyntax ? 'btn-toggle-active' : ''}`}
          title="Toggle FLARE Syntax View"
        >
          <FiCode />
          {showSyntax ? 'Hide Syntax' : 'Show Syntax'}
        </button>

        <button
          onClick={handleRunWorkflow}
          disabled={isRunning}
          className={`px-6 py-2 rounded font-medium text-sm transition-colors ${isRunning
            ? 'bg-gray-300 dark:bg-gray-700 text-gray-500 dark:text-gray-400 cursor-not-allowed'
            : 'bg-orange-700 text-white hover:bg-orange-800'
            }`}
        >
          {isRunning ? '⏳ Running...' : '▶ Run Workflow'}
        </button>

        {isRunning && (
          <button
            onClick={cancelRun}
            className="px-4 py-2 bg-red-700 text-white rounded hover:bg-red-800 text-sm font-medium"
            title="Cancel the run (Escape)"
          >
            Cancel
          </button>
        )}

        <button
          onClick={() => setShowSettings(true)}
          className="btn-icon px-3 py-2"
          title="Settings (API key)"
          aria-label="Settings"
        >
          <FiSettings />
        </button>

        <div className="toolbar-meta">
          <span className="mr-2">Nodes: {nodes.length}</span>
          <span>Connections: {edges.length}</span>
          <ThemeToggle />
        </div>
      </div>

      <SettingsModal isOpen={showSettings} onClose={() => setShowSettings(false)} />

      {/* Connection validation toast */}
      {validationMessage && (
        <div className="fixed top-24 left-1/2 -translate-x-1/2 z-50 bg-red-700/90 text-white text-sm px-4 py-2 rounded-lg shadow-lg pointer-events-none">
          ⚠️ {validationMessage}
        </div>
      )}

      {(runError || loadError) && (
        <div role="alert" className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 max-w-lg flex gap-3 items-start bg-red-700 text-white text-sm px-4 py-2 rounded-lg shadow-lg whitespace-pre-line">
          <span>{runError ?? loadError}</span>
          {runError && (
            <button type="button" aria-label="Dismiss" onClick={() => setRunError(null)} className="!p-0 !bg-transparent text-white">
              ✕
            </button>
          )}
        </div>
      )}

      {/* Share copied toast */}
      {showCopied && (
        <div className="fixed top-24 left-1/2 -translate-x-1/2 z-50 bg-green-700/90 text-white text-sm px-4 py-2 rounded-lg shadow-lg pointer-events-none">
          ✓ Link copied to clipboard!
        </div>
      )}

      {/* Execution progress overlay */}
      <ExecutionMonitor besideSyntax={showSyntax} />

      {/* Canvas */}
      <main style={{ flex: 1, display: 'flex', overflow: 'hidden' }}>
        <div className="reactflow-canvas" style={{ flex: 1, position: 'relative' }}>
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
              onNodeDragStart={recordHistory}
              nodeDragThreshold={2}
              onInit={(instance) => { reactFlowInstance.current = instance; }}
              isValidConnection={isValidConnection}
              fitView
              defaultViewport={{ x: 0, y: 0, zoom: 0.8 }}
              style={{ width: '100%', height: '100%' }}
            >
              <Controls />
              <MiniMap />
              <Background variant={BackgroundVariant.Dots} gap={12} size={1} />
            </ReactFlow>
          </HandleContextMenuContext.Provider>
        </div>
        {showSyntax && <SyntaxView />}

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
    </div >
  );
}

export default App;
