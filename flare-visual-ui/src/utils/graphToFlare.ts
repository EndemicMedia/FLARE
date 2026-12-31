/**
 * Graph-to-FLARE compiler.
 * The single source of truth for what a graph means: the Syntax pane shows its
 * text and Run executes the same text.
 */
import {
  FlareParseError,
  parseFlareCommand,
  planFlareDocument,
  modelOperations,
  patterns,
  printFlare,
  resolveModelId,
  type OperationSpec,
  type ParsedFlareCommand,
} from '@flare/core';
import type {
  FlareNode,
  ModelQueryNodeData,
  ParameterNodeData,
  PostProcessingNodeData,
  TextInputNodeData,
} from '../types/nodes';
import { readReferences } from './references';
import type { FlareEdge } from '../types/edges';
import { topologicalSort } from './topologicalSort';
import { getOperationById } from '../constants/postProcessing';
import { unconnectedNodes } from './connections';

export interface CompiledWorkflow {
  inputId: string;
  /** Which entries of `models` belong to each Model Query node. */
  modelSlots: { nodeId: string; start: number; count: number }[];
  modelNodeIds: string[];
  postNodeIds: string[];
  /** Operation of each post node, and its position among the command's operations. */
  postOperations: string[];
  postSteps: number[];
  outputIds: string[];
  /** Model ids in command order. */
  models: string[];
  command: ParsedFlareCommand;
  text: string;
  /** Positions of the workflows whose results this one uses. */
  needs: number[];
}

export interface CompilationResult {
  success: boolean;
  flareCommand?: string;
  /** Every workflow that compiled, also when others have errors. */
  workflows: CompiledWorkflow[];
  errors: string[];
  warnings: string[];
}

export function compileGraphToFlare(nodes: FlareNode[], edges: FlareEdge[]): CompilationResult {
  const { errors, warnings } = validateGraph(nodes, edges);
  const workflows: CompiledWorkflow[] = [];
  if (errors.length > 0) return { success: false, workflows, errors, warnings };

  const imageOnly =
    !nodes.some((n) => n.type === 'modelQuery') && nodes.some((n) => n.type === 'imageGeneration');
  if (imageOnly) return { success: true, flareCommand: '', workflows, errors, warnings };

  compilePaths(nodes, edges, workflows, errors, warnings);
  linkCommands(workflows, errors);

  if (workflows.length === 0 && errors.length === 0) {
    errors.push(
      'Nothing is connected yet: drag from the dot on the right of a Prompt to a Model, then from the Model to an Output.'
    );
  }
  const loose = unconnectedNodes(nodes, edges).size;
  if (loose > 0) {
    warnings.push(
      loose === 1
        ? '1 node is not connected and is not part of the run.'
        : `${loose} nodes are not connected and are not part of the run.`
    );
  }

  return {
    success: errors.length === 0,
    flareCommand: errors.length === 0 ? workflows.map((w) => w.text).join('\n\n') : undefined,
    workflows,
    errors,
    warnings,
  };
}

/** `let:` and `{$name}`: which command waits for which, and what cannot be resolved. */
function linkCommands(workflows: CompiledWorkflow[], errors: string[]): void {
  if (!workflows.some((w) => w.command.name !== undefined || w.command.refs?.length)) return;
  // The call limit is checked when the run starts.
  const plan = planFlareDocument(workflows.map((w) => w.text).join('\n\n'), { maxCalls: Infinity });
  plan.forEach(({ needs, error }, i) => {
    workflows[i].needs = needs;
    if (error && !errors.includes(error.message)) errors.push(error.message);
  });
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
        'Chaining is not supported: a model cannot read the answer of another node. Connect the Prompt to each model.'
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
        throw new Error('An Operation needs model answers: connect the Prompt to a Model node.');
      }
    }
  }

  const inputs = path.filter((n) => n.type === 'textInput');
  if (inputs.length > 1) throw new Error('A FLARE command has one prompt: two Prompts cannot be combined.');
  const input = inputs[0];
  const settings = input.data as TextInputNodeData;
  const prompt = (settings.text ?? '').trim();
  if (!prompt) throw new Error('The Prompt is empty: write what to ask');

  const inner = edges.filter((e) => ids.has(e.source) && ids.has(e.target));
  const ordered = topologicalSort(path, inner).order.map((id) => byId.get(id)!);
  const models: string[] = [];
  const modelSlots: CompiledWorkflow['modelSlots'] = [];
  const temperatures: number[] = [];
  const legacy: string[] = [];
  const posts: { id: string; spec: OperationSpec }[] = [];

  const checkModel = (model: string) => {
    if (!patterns.modelId.test(model)) throw new Error(`Invalid model id: "${model}"`);
    const sent = resolveModelId(model);
    const warning = `${model} is not a relay model: it is sent as ${sent}.`;
    if (sent !== model && !warnings.includes(warning)) warnings.push(warning);
  };

  for (const node of ordered) {
    if (node.type !== 'modelQuery') continue;
    const data = node.data as ModelQueryNodeData & { postProcessing?: string };
    const own = data.models?.length ? data.models : data.model ? [data.model] : [];
    if (own.length === 0) throw new Error('A Model node has no model selected');
    own.forEach(checkModel);
    modelSlots.push({ nodeId: node.id, start: models.length, count: own.length });
    models.push(...own);
    if (data.temperature !== undefined) temperatures.push(data.temperature);
    // Saved workflows from before post-processing had its own node.
    if (data.postProcessing && !legacy.includes(data.postProcessing)) legacy.push(data.postProcessing);
  }
  for (const node of ordered) {
    if (node.type !== 'postProcessing') continue;
    const { operation, model } = node.data as PostProcessingNodeData;
    // A model left over from another operation does not apply to one that calls none.
    const own = modelOperations.has(operation) ? model : undefined;
    if (own) checkModel(own);
    posts.push({ id: node.id, spec: { name: operation, ...(own ? { model: own } : {}) } });
  }
  // A legacy Model Query setting that a node also names runs once.
  const extra = legacy
    .filter((name) => !posts.some((p) => p.spec.name === name))
    .map((name) => ({ name: name as OperationSpec['name'] }));
  const operations = [...extra, ...posts.map((p) => p.spec)];

  const temperature = commandTemperature(nodes, edges, ids, settings.temperature, temperatures, warnings);
  [...(settings.first ?? []), ...(settings.check ? [settings.check] : [])].forEach(checkModel);
  const asked = readReferences(prompt, 'prompt');
  const system = readReferences(settings.system?.trim() ?? '', 'system');
  const refs = [...system.refs, ...asked.refs];

  let text: string;
  try {
    text = printFlare({
      ...(settings.name?.trim() ? { name: settings.name.trim() } : {}),
      ...(settings.first ? { first: settings.first } : {}),
      ...(settings.first && settings.check ? { check: settings.check } : {}),
      model: models,
      ...(temperature === undefined ? {} : { temp: temperature }),
      ...(settings.maxTokens === undefined ? {} : { maxTokens: settings.maxTokens }),
      ...(system.text ? { system: system.text } : {}),
      ...(refs.length ? { refs } : {}),
      strict: Boolean(settings.strict),
      exact: Boolean(settings.exact),
      operations,
      prompt: asked.text,
    });
  } catch (error) {
    if (error instanceof FlareParseError) throw new Error(error.message);
    throw error;
  }
  skippedOperations(operations, models.length).forEach((warning) => {
    if (!warnings.includes(warning)) warnings.push(warning);
  });

  return {
    inputId: input.id,
    modelSlots,
    modelNodeIds: modelSlots.map((slot) => slot.nodeId),
    postNodeIds: posts.map((p) => p.id),
    postOperations: posts.map((p) => p.spec.name),
    postSteps: posts.map((_, i) => extra.length + i),
    outputIds: ends.filter((id) => typeOf(id) === 'output'),
    models,
    command: parseFlareCommand(text),
    text,
    needs: [],
  };
}

/** A Temperature node decides, then the command setting, then what Model Query nodes of old workflows say. */
function commandTemperature(
  nodes: FlareNode[],
  edges: FlareEdge[],
  path: Set<string>,
  setting: number | undefined,
  fromModelNodes: number[],
  warnings: string[]
): number | undefined {
  // A Parameter node counts for the command it is wired into, at any node of the path.
  const parameters = nodes.filter(
    (n) =>
      n.type === 'parameter' &&
      (n.data as ParameterNodeData).paramType === 'temperature' &&
      edges.some((e) => (e.source === n.id && path.has(e.target)) || (e.target === n.id && path.has(e.source)))
  );
  const fromParameters = [...new Set(parameters.map((n) => (n.data as ParameterNodeData).value))];
  const fromModels = [...new Set(fromModelNodes)];
  const conflict = (values: number[], what: string, fix: string) =>
    new Error(`A FLARE command has one temperature, but its ${what} differ (${values.join(', ')}). ${fix}`);
  const replaced = (by: string, value: number, what: string, others: number[]) => {
    const warning = `${by} (${value}) replaces ${what} (${others.join(', ')}).`;
    if (others.some((t) => t !== value) && !warnings.includes(warning)) warnings.push(warning);
  };
  if (fromParameters.length > 1) {
    throw conflict(fromParameters, 'Temperature nodes', 'Set them to the same value, or remove all but one.');
  }
  if (fromParameters.length === 1) {
    replaced('The Temperature node', fromParameters[0], 'the Model node setting', fromModels);
    if (setting !== undefined) replaced('The Temperature node', fromParameters[0], 'the command setting', [setting]);
    return fromParameters[0];
  }
  if (setting !== undefined) {
    replaced('The command setting', setting, 'the Model node setting', fromModels);
    return setting;
  }
  if (fromModels.length > 1) {
    throw conflict(fromModels, 'Model nodes', 'Set one temperature under Command options on the Prompt.');
  }
  return fromModels[0];
}

/** `vote`, `sum` and `diff` do nothing to a single answer. */
function skippedOperations(operations: OperationSpec[], models: number): string[] {
  let answers = models;
  const warnings: string[] = [];
  for (const { name } of operations) {
    if (name === 'filter') continue;
    if (answers < 2 && (name === 'vote' || name === 'sum' || name === 'diff' || name === 'majority')) {
      const label = getOperationById(name)?.name ?? name;
      warnings.push(`${label} has only one answer to work on and will do nothing.`);
    }
    answers = 1;
  }
  return warnings;
}

/** The temperature a Parameter node sets for the commands of this Text Input. */
export function temperatureFromParameter(nodes: FlareNode[], edges: FlareEdge[], inputId: string): number | undefined {
  if (!nodes.some((n) => n.type === 'parameter')) return undefined;
  const ids = new Set(downstream(inputId, nodes, edges).map((n) => n.id));
  const parameter = nodes.find(
    (n) =>
      n.type === 'parameter' &&
      edges.some((e) => (e.source === n.id && ids.has(e.target)) || (e.target === n.id && ids.has(e.source)))
  );
  return parameter ? (parameter.data as ParameterNodeData).value : undefined;
}

/** Model Query nodes fed by this Text Input. */
export function modelNodesOf(nodes: FlareNode[], edges: FlareEdge[], inputId: string): FlareNode[] {
  return downstream(inputId, nodes, edges).filter((n) => n.type === 'modelQuery');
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
