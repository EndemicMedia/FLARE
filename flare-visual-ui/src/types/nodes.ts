/**
 * Node Type Definitions
 *
 * Defines all node types for the FLARE visual workflow builder.
 * Compatible with ReactFlow and maps to FLARE language semantics.
 */

import type { Node } from 'reactflow';
import type { ModelRun, RunDetails, StepRun } from './run';

/**
 * Available node types in the workflow
 */
export type NodeType =
  | 'textInput'
  | 'modelQuery'
  | 'parameter'
  | 'postProcessing'
  | 'output'
  | 'imageGeneration';

/**
 * Node execution status
 */
export type NodeStatus = 'idle' | 'queued' | 'loading' | 'running' | 'success' | 'completed' | 'error';

/**
 * Base properties shared by all node data types
 */
export interface BaseNodeData {
  status?: NodeStatus;
  error?: string;
}

/**
 * Settings of the whole command a prompt belongs to.
 */
export interface CommandSettings {
  /** Absent means not written in the command; the engine then sends 1. */
  temperature?: number;
  /** `max:`, sent as `max_tokens`. */
  maxTokens?: number;
  system?: string;
  /** A failed operation is an error instead of a fallback. */
  strict?: boolean;
  /** Ask only the models the command names. */
  exact?: boolean;
  /** `let:`: other prompts use the result as `{$name}`. */
  name?: string;
  /** `first:`: asked before the connected models, which are then asked only if needed. */
  first?: string[];
  /** `check:`: judges the answer of a single `first` model. */
  check?: string;
}

/**
 * Text Input Node
 * The prompt, and the settings of the commands that use it.
 */
export interface TextInputNodeData extends BaseNodeData, CommandSettings {
  text: string;
  placeholder?: string;
}

/**
 * Model Query Node
 * Represents single model selection and execution
 */
export interface ModelQueryNodeData extends BaseNodeData {
  model?: string;           // Single model (new architecture)
  models: string[];         // Array for backwards compatibility
  temperature?: number;
  result?: string;          // Single result from the model
  results?: string[];       // Array for backwards compatibility
  /** What the last run asked and got, per distinct call. */
  report?: ModelRun[];
}

/**
 * Parameter Node
 * Represents FLARE parameters like temperature
 */
export interface ParameterNodeData extends BaseNodeData {
  paramType: 'temperature';
  value: number;
  min: number;
  max: number;
}

/**
 * Post-Processing Node
 * Represents operations like sum, vote, comb, diff, exp, filter
 * Supports multiple dynamic inputs
 */
export interface PostProcessingNodeData extends BaseNodeData {
  operation: 'sum' | 'vote' | 'comb' | 'diff' | 'exp' | 'filter' | 'majority';
  model?: string; // Optional model for post-processing (e.g., vote_model)
  inputCount?: number; // Number of input handles (default: 2)
  inputs?: string[]; // Array of input values
  result?: string;
  /** What the last run did at this step, per command that runs it. */
  report?: StepRun[];
}

/**
 * Output Node
 * Displays final results from workflow execution
 */
export interface OutputNodeData extends BaseNodeData {
  displayMode: 'text' | 'json' | 'markdown';
  content: string | null;
  imageUrl?: string;
  /** What failed on the way to this content: models, or operations that fell back. */
  warning?: string;
  /** Status, models, operations, usage and timing of the run that wrote the content. */
  details?: RunDetails;
  /** All images of the run, when more than one was asked for. */
  imageUrls?: string[];
  /** The command that wrote the content: when the graph says otherwise, the content is stale. */
  ranCommand?: string;
}

/**
 * Image Generation Node
 * Represents image generation as a relay media job
 */
export interface ImageGenerationNodeData extends BaseNodeData {
  prompt?: string;
  width?: number;
  height?: number;
  model?: string;
  seed?: number | null;
  /** Other parameters of the chosen model (steps, format, ...), as the relay names them. */
  params?: Record<string, string | number | boolean>;
  imageUrl?: string;
  /** Images per run, 1 to 4. Default 1. */
  count?: number;
  imageUrls?: string[];
}

/**
 * Union type for all possible node data types
 */
export type NodeData =
  | TextInputNodeData
  | ModelQueryNodeData
  | ParameterNodeData
  | PostProcessingNodeData
  | OutputNodeData
  | ImageGenerationNodeData;

/**
 * Complete node structure for the workflow
 * Based on ReactFlow's Node interface so it inherits position/selected/etc.
 */
export type FlareNode = Node<NodeData> & { type: NodeType };

/**
 * Type guard for TextInputNodeData
 */
export function isTextInputNode(data: NodeData): data is TextInputNodeData {
  return 'text' in data;
}

/**
 * Type guard for ModelQueryNodeData
 */
export function isModelQueryNode(data: NodeData): data is ModelQueryNodeData {
  return 'models' in data;
}

/**
 * Type guard for ParameterNodeData
 */
export function isParameterNode(data: NodeData): data is ParameterNodeData {
  return 'paramType' in data;
}

/**
 * Type guard for PostProcessingNodeData
 */
export function isPostProcessingNode(data: NodeData): data is PostProcessingNodeData {
  return 'operation' in data;
}

/**
 * Type guard for OutputNodeData
 */
export function isOutputNode(data: NodeData): data is OutputNodeData {
  return 'displayMode' in data;
}
