/**
 * Graph-to-FLARE compiler.
 * The single source of truth for what a graph means: the Syntax pane shows its
 * text and Run executes the same text.
 */
import { escapeFlarePrompt, parseFlareCommand, type ParsedFlareCommand } from '@flare/core';
import type {
  FlareNode,
  ModelQueryNodeData,
  ParameterNodeData,
  PostProcessingNodeData,
  TextInputNodeData,
} from '../types/nodes';
import type { FlareEdge } from '../types/edges';
import { topologicalSort } from './topologicalSort';

export interface CompiledWorkflow {
  inputId: string;
  modelNodeIds: string[];
  postNodeIds: string[];
  outputIds: string[];
  /** Model ids in command order. */
  models: string[];
  command: ParsedFlareCommand;
  text: string;
}

export interface CompilationResult {
  success: boolean;
  flareCommand?: string;
  /** Every workflow that compiled, also when others have errors. */
  workflows: CompiledWorkflow[];
  errors: string[];
  warnings: string[];
}

const MODEL_ID = /^[^\s,`{}]+$/;

export function compileGraphToFlare(nodes: FlareNode[], edges: FlareEdge[]): CompilationResult {
  const { errors, warnings } = validateGraph(nodes, edges);
  const workflows: CompiledWorkflow[] = [];
  if (errors.length > 0) return { success: false, workflows, errors, warnings };

  for (const input of nodes.filter((n) => n.type === 'textInput')) {
    try {
      const workflow = compileWorkflow(input, nodes, edges, warnings);
      if (workflow) workflows.push(workflow);
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error));
    }
  }

  if (workflows.length === 0 && errors.length === 0) errors.push('No valid workflows to compile');

  return {
    success: errors.length === 0,
    flareCommand: errors.length === 0 ? workflows.map((w) => w.text).join('\n\n') : undefined,
    workflows,
    errors,
    warnings,
  };
}

/** Nodes downstream of `startId`. Image nodes start a workflow of their own. */
function downstream(startId: string, nodes: FlareNode[], edges: FlareEdge[]): FlareNode[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const seen = new Set([startId]);
  const queue = [startId];
  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const edge of edges) {
      if (edge.source !== current || seen.has(edge.target)) continue;
      if (byId.get(edge.target)?.type === 'imageGeneration') continue;
      seen.add(edge.target);
      queue.push(edge.target);
    }
  }
  return nodes.filter((n) => seen.has(n.id));
}

function compileWorkflow(
  input: FlareNode,
  nodes: FlareNode[],
  edges: FlareEdge[],
  warnings: string[]
): CompiledWorkflow | null {
  const reachable = downstream(input.id, nodes, edges);
  const ids = new Set(reachable.map((n) => n.id));
  const inner = edges.filter((e) => ids.has(e.source) && ids.has(e.target));
  const prompt = ((input.data as TextInputNodeData).text ?? '').trim();
  const label = prompt.slice(0, 20);

  const { order, cycles } = topologicalSort(reachable, inner);
  if (cycles.length > 0) throw new Error(`Cycle detected in workflow starting from "${label}..."`);

  if (!reachable.some((n) => n.type === 'modelQuery')) {
    const feedsImage = edges.some(
      (e) => e.source === input.id && nodes.find((n) => n.id === e.target)?.type === 'imageGeneration'
    );
    if (!feedsImage) warnings.push(`Workflow "${label}..." has no models - skipping`);
    return null;
  }
  if (!prompt) throw new Error('Text Input is empty: enter a prompt');

  const byId = new Map(reachable.map((n) => [n.id, n]));
  const ordered = order.map((id) => byId.get(id)!);
  const models: string[] = [];
  const temperatures: number[] = [];
  const operations: string[] = [];
  const operationModels = new Map<string, string>();
  const modelNodeIds: string[] = [];
  const postNodeIds: string[] = [];

  const addOperation = (operation: string, model?: string) => {
    if (!operations.includes(operation)) operations.push(operation);
    if (model) {
      if (!MODEL_ID.test(model)) throw new Error(`Invalid model id: "${model}"`);
      operationModels.set(operation, model);
    }
  };

  for (const node of ordered) {
    if (node.type === 'modelQuery') {
      const data = node.data as ModelQueryNodeData & { postProcessing?: string };
      const own = data.models?.length ? data.models : data.model ? [data.model] : [];
      if (own.length === 0) throw new Error('A Model Query node has no model selected');
      for (const model of own) {
        if (!MODEL_ID.test(model)) throw new Error(`Invalid model id: "${model}"`);
        if (!models.includes(model)) models.push(model);
      }
      if (data.temperature !== undefined) temperatures.push(data.temperature);
      // Saved workflows from before post-processing had its own node.
      if (data.postProcessing) addOperation(data.postProcessing);
      modelNodeIds.push(node.id);
      if (inner.some((e) => e.target === node.id && byId.get(e.source)?.type !== 'textInput' && byId.get(e.source)?.type !== 'parameter')) {
        warnings.push('Chaining is not supported: all models receive the text input');
      }
    } else if (node.type === 'postProcessing') {
      const data = node.data as PostProcessingNodeData;
      addOperation(data.operation, data.model);
      postNodeIds.push(node.id);
    }
  }

  if (new Set(temperatures).size > 1) {
    warnings.push('A FLARE command has one temperature: the last one is used');
  }
  // A Parameter node counts whether it is wired after the input or only into a model.
  const parameter = nodes
    .filter((n) => n.type === 'parameter')
    .filter((n) => ids.has(n.id) || edges.some((e) => e.source === n.id && ids.has(e.target)))
    .map((n) => n.data as ParameterNodeData)
    .filter((d) => d.paramType === 'temperature')
    .pop();
  const temperature = parameter?.value ?? temperatures[temperatures.length - 1];

  const parts = ['flare', `model:${models.join(',')}`];
  if (temperature !== undefined) parts.push(`temp:${Number(temperature.toFixed(2))}`);
  for (const operation of operations) {
    const model = operationModels.get(operation);
    parts.push(model ? `${operation}:${model}` : operation);
  }
  const text = `{ ${parts.join(' ')} \`${escapeFlarePrompt(prompt)}\` }`;

  return {
    inputId: input.id,
    modelNodeIds,
    postNodeIds,
    outputIds: reachable.filter((n) => n.type === 'output').map((n) => n.id),
    models,
    command: parseFlareCommand(text),
    text,
  };
}

function validateGraph(nodes: FlareNode[], edges: FlareEdge[]) {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (nodes.length === 0) {
    errors.push('Workflow is empty');
    return { errors, warnings };
  }
  if (!nodes.some((n) => n.type === 'textInput')) {
    errors.push('Workflow must have at least one text input node');
  }
  if (!nodes.some((n) => n.type === 'modelQuery')) {
    errors.push('Workflow must have at least one model query node');
  }
  if (!nodes.some((n) => n.type === 'output')) warnings.push('Workflow has no output node');

  const nodeIds = new Set(nodes.map((n) => n.id));
  for (const edge of edges) {
    if (!nodeIds.has(edge.source)) errors.push(`Edge references non-existent source node: ${edge.source}`);
    if (!nodeIds.has(edge.target)) errors.push(`Edge references non-existent target node: ${edge.target}`);
  }
  return { errors, warnings };
}

/** True for exactly one valid flat FLARE command. */
export function validateFlareCommand(command: string): boolean {
  try {
    parseFlareCommand(command);
    return true;
  } catch {
    return false;
  }
}

export function extractPromptFromFlare(command: string): string | null {
  const match = command.match(/`([^`]+)`/);
  return match ? match[1] : null;
}

export function extractModelsFromFlare(command: string): string[] {
  const match = command.match(/model:([^\s`]+)/);
  return match ? match[1].split(',') : [];
}
