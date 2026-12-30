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
  /** Which entries of `models` belong to each Model Query node. */
  modelSlots: { nodeId: string; start: number; count: number }[];
  modelNodeIds: string[];
  postNodeIds: string[];
  /** Operation of each post node, and the post node to show the result on if there is no Output. */
  postOperations: string[];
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

  const imageOnly =
    !nodes.some((n) => n.type === 'modelQuery') && nodes.some((n) => n.type === 'imageGeneration');
  if (imageOnly) return { success: true, flareCommand: '', workflows, errors, warnings };

  compilePaths(nodes, edges, workflows, errors, warnings);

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

const label = (input: FlareNode) => ((input.data as TextInputNodeData).text ?? '').trim().slice(0, 20);

/**
 * One command per end of the graph: an Output, or a model or post-processing node
 * that leads nowhere. Each command holds only what is upstream of its end.
 */
function compilePaths(
  nodes: FlareNode[],
  edges: FlareEdge[],
  workflows: CompiledWorkflow[],
  errors: string[],
  warnings: string[]
): void {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const fed = new Set<string>();

  for (const input of nodes.filter((n) => n.type === 'textInput')) {
    const reachable = downstream(input.id, nodes, edges);
    const ids = new Set(reachable.map((n) => n.id));
    const inner = edges.filter((e) => ids.has(e.source) && ids.has(e.target));
    if (topologicalSort(reachable, inner).cycles.length > 0) {
      errors.push(`Cycle detected in workflow starting from "${label(input)}..."`);
      continue;
    }
    if (!reachable.some((n) => n.type === 'modelQuery')) {
      const feedsImage = edges.some(
        (e) => e.source === input.id && byId.get(e.target)?.type === 'imageGeneration'
      );
      if (!feedsImage) warnings.push(`Workflow "${label(input)}..." has no models - skipping`);
      continue;
    }
    reachable.forEach((n) => fed.add(n.id));
  }

  const leadsOn = (id: string) =>
    edges.some(
      (e) => e.source === id && ['modelQuery', 'postProcessing', 'output'].includes(byId.get(e.target)?.type ?? '')
    );
  const sinks: string[][] = [];
  // Model nodes that lead nowhere share one command per prompt.
  const loose = new Map<string, string[]>();
  for (const node of nodes) {
    if (!fed.has(node.id)) continue;
    if (node.type === 'output' || (node.type === 'postProcessing' && !leadsOn(node.id))) sinks.push([node.id]);
    else if (node.type === 'modelQuery' && !leadsOn(node.id)) {
      const key = edges
        .filter((e) => e.target === node.id && fed.has(e.source))
        .map((e) => e.source)
        .sort()
        .join();
      loose.set(key, [...(loose.get(key) ?? []), node.id]);
    }
  }
  sinks.push(...loose.values());

  const seen = new Map<string, CompiledWorkflow>();
  for (const ends of sinks) {
    try {
      const workflow = compilePath(ends, nodes, edges, fed, warnings);
      if (!workflow) continue;
      const key = [workflow.inputId, ...workflow.modelNodeIds, '|', ...workflow.postNodeIds].join(' ');
      const same = seen.get(key);
      if (same) same.outputIds.push(...workflow.outputIds);
      else {
        seen.set(key, workflow);
        workflows.push(workflow);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!errors.includes(message)) errors.push(message);
    }
  }
}

function compilePath(
  ends: string[],
  nodes: FlareNode[],
  edges: FlareEdge[],
  fed: Set<string>,
  warnings: string[]
): CompiledWorkflow | null {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const typeOf = (id: string) => byId.get(id)?.type;
  // A Parameter node wired between two nodes passes the connection through.
  const sources = (id: string): string[] =>
    edges
      .filter((e) => e.target === id && fed.has(e.source))
      .flatMap((e) => (typeOf(e.source) === 'parameter' ? sources(e.source) : [e.source]));

  const ids = new Set(ends);
  const queue = [...ends];
  while (queue.length > 0) {
    for (const source of sources(queue.shift()!)) {
      if (!ids.has(source)) {
        ids.add(source);
        queue.push(source);
      }
    }
  }
  const path = nodes.filter((n) => ids.has(n.id));
  if (!path.some((n) => n.type === 'modelQuery')) return null;

  for (const node of path) {
    const types = sources(node.id).map(typeOf);
    if (node.type === 'modelQuery' && types.some((t) => t !== 'textInput')) {
      throw new Error(
        'Chaining is not supported: a model cannot read the answer of another node. Connect the Text Input to each model.'
      );
    }
    if (node.type === 'postProcessing' || node.type === 'output') {
      const posts = types.filter((t) => t === 'postProcessing').length;
      if (posts > 0 && types.length > 1) {
        throw new Error(
          'A flat FLARE command runs its operations one after another on all answers: branches cannot be merged. ' +
            'Connect the models to the first operation and chain the operations.'
        );
      }
      if (node.type === 'postProcessing' && types.includes('textInput')) {
        throw new Error('Post-Processing needs model answers: connect the Text Input to a Model Query node.');
      }
    }
  }

  const inputs = path.filter((n) => n.type === 'textInput');
  if (inputs.length > 1) throw new Error('A FLARE command has one prompt: two Text Inputs cannot be combined.');
  const input = inputs[0];
  const prompt = ((input.data as TextInputNodeData).text ?? '').trim();
  if (!prompt) throw new Error('Text Input is empty: enter a prompt');

  const inner = edges.filter((e) => ids.has(e.source) && ids.has(e.target));
  const ordered = topologicalSort(path, inner).order.map((id) => byId.get(id)!);
  const models: string[] = [];
  const modelSlots: CompiledWorkflow['modelSlots'] = [];
  const temperatures: number[] = [];
  const operations: string[] = [];
  const operationModels = new Map<string, string>();
  const postNodeIds: string[] = [];
  const postOperations: string[] = [];

  const checkModel = (model: string) => {
    if (!MODEL_ID.test(model)) throw new Error(`Invalid model id: "${model}"`);
  };

  for (const node of ordered) {
    if (node.type !== 'modelQuery') continue;
    const data = node.data as ModelQueryNodeData & { postProcessing?: string };
    const own = data.models?.length ? data.models : data.model ? [data.model] : [];
    if (own.length === 0) throw new Error('A Model Query node has no model selected');
    own.forEach(checkModel);
    modelSlots.push({ nodeId: node.id, start: models.length, count: own.length });
    models.push(...own);
    if (data.temperature !== undefined) temperatures.push(data.temperature);
    // Saved workflows from before post-processing had its own node.
    if (data.postProcessing && !operations.includes(data.postProcessing)) operations.push(data.postProcessing);
  }
  for (const node of ordered) {
    if (node.type !== 'postProcessing') continue;
    const { operation, model } = node.data as PostProcessingNodeData;
    if (postOperations.includes(operation)) {
      throw new Error(`A FLARE command runs each operation once: "${operation}" appears twice on one path.`);
    }
    // A legacy Model Query setting may already have added it.
    if (!operations.includes(operation)) operations.push(operation);
    if (model) {
      checkModel(model);
      operationModels.set(operation, model);
    }
    postNodeIds.push(node.id);
    postOperations.push(operation);
  }

  // A Parameter node counts for the command it is wired into, at any node of the path.
  const parameters = nodes.filter(
    (n) =>
      n.type === 'parameter' &&
      (n.data as ParameterNodeData).paramType === 'temperature' &&
      edges.some((e) => (e.source === n.id && ids.has(e.target)) || (e.target === n.id && ids.has(e.source)))
  );
  const fromParameters = [...new Set(parameters.map((n) => (n.data as ParameterNodeData).value))];
  const fromModels = [...new Set(temperatures)];
  const conflict = (values: number[], what: string) =>
    new Error(
      `A FLARE command has one temperature, but its ${what} differ (${values.join(', ')}). Set them to the same value.`
    );
  if (fromParameters.length > 1) throw conflict(fromParameters, 'Temperature nodes');
  if (fromParameters.length === 0 && fromModels.length > 1) throw conflict(fromModels, 'Model Query nodes');
  const temperature = fromParameters[0] ?? fromModels[0];
  if (fromParameters.length === 1 && fromModels.some((t) => t !== temperature)) {
    const warning = `The Temperature node (${temperature}) replaces the Model Query setting (${fromModels.join(', ')}).`;
    if (!warnings.includes(warning)) warnings.push(warning);
  }

  const parts = ['flare', `model:${models.join(',')}`];
  if (temperature !== undefined) parts.push(`temp:${plainDecimal(temperature)}`);
  for (const operation of operations) {
    const model = operationModels.get(operation);
    parts.push(model ? `${operation}:${model}` : operation);
  }
  const text = `{ ${parts.join(' ')} \`${escapeFlarePrompt(prompt)}\` }`;

  return {
    inputId: input.id,
    modelSlots,
    modelNodeIds: modelSlots.map((slot) => slot.nodeId),
    postNodeIds,
    postOperations,
    outputIds: ends.filter((id) => typeOf(id) === 'output'),
    models,
    command: parseFlareCommand(text),
    text,
  };
}

/** The number as typed; the parser takes no exponent notation. */
const plainDecimal = (value: number) => (String(value).includes('e') ? value.toFixed(20).replace(/\.?0+$/, '') : String(value));

/** The temperature a Parameter node sets for a command containing this Model Query node. */
export function temperatureFromParameter(nodes: FlareNode[], edges: FlareEdge[], modelNodeId: string): number | undefined {
  if (!nodes.some((n) => n.type === 'parameter')) return undefined;
  const workflow = compileGraphToFlare(nodes, edges).workflows.find((w) => w.modelNodeIds.includes(modelNodeId));
  const ids = new Set(workflow ? [workflow.inputId, ...workflow.modelNodeIds, ...workflow.postNodeIds, ...workflow.outputIds] : []);
  const parameter = nodes.find(
    (n) =>
      n.type === 'parameter' &&
      edges.some((e) => (e.source === n.id && ids.has(e.target)) || (e.target === n.id && ids.has(e.source)))
  );
  return parameter ? (parameter.data as ParameterNodeData).value : undefined;
}

function validateGraph(nodes: FlareNode[], edges: FlareEdge[]) {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (nodes.length === 0) {
    errors.push('Workflow is empty');
    return { errors, warnings };
  }
  const imageOnly =
    !nodes.some((n) => n.type === 'modelQuery') && nodes.some((n) => n.type === 'imageGeneration');
  if (imageOnly) return { errors, warnings };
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
