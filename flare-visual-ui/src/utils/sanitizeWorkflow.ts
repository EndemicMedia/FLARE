/**
 * What belongs to a workflow definition: validation on import, and removal of
 * run results before saving or sharing.
 */
import type { FlareNode } from '../types/nodes';
import type { FlareEdge } from '../types/edges';

const RUNTIME_DATA = ['status', 'error', 'result', 'results', 'inputs', 'imageUrl', 'imageUrls', 'warning', 'report', 'details', 'ranCommand'];
const NODE_TYPES = ['textInput', 'modelQuery', 'parameter', 'postProcessing', 'output', 'imageGeneration'];
/** Node types of earlier versions that are no longer offered. */
const REMOVED_TYPES = ['flareCommand'];
const OPERATIONS = ['sum', 'vote', 'comb', 'diff', 'exp', 'filter', 'majority'];

export function stripRuntimeState(nodes: FlareNode[]): FlareNode[] {
  return nodes.map((node) => {
    const data = { ...node.data } as Record<string, unknown>;
    RUNTIME_DATA.forEach((key) => delete data[key]);
    if (node.type === 'output') data.content = null;
    return { id: node.id, type: node.type, position: node.position, data: data as unknown as FlareNode['data'] };
  });
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isScalar = (value: unknown) => ['string', 'number', 'boolean'].includes(typeof value);
const optional = (value: unknown, type: 'string' | 'number' | 'boolean') => value === undefined || value === null || typeof value === type;

function checkNode(node: unknown): FlareNode {
  if (!isObject(node) || typeof node.id !== 'string' || typeof node.type !== 'string') {
    throw new Error('A node has no id or type');
  }
  const { id, type, position, data } = node;
  if (!NODE_TYPES.includes(type)) throw new Error(`Unknown node type: ${type}`);
  if (!isObject(position) || !Number.isFinite(position.x) || !Number.isFinite(position.y)) {
    throw new Error(`Node ${id} has no position`);
  }
  if (!isObject(data)) throw new Error(`Node ${id} has no data`);

  const valid =
    optional(data.text, 'string') &&
    optional(data.model, 'string') &&
    optional(data.prompt, 'string') &&
    optional(data.content, 'string') &&
    optional(data.temperature, 'number') &&
    optional(data.maxTokens, 'number') &&
    optional(data.system, 'string') &&
    optional(data.strict, 'boolean') &&
    optional(data.exact, 'boolean') &&
    optional(data.name, 'string') &&
    optional(data.check, 'string') &&
    (data.first === undefined || (Array.isArray(data.first) && data.first.every((m) => typeof m === 'string'))) &&
    optional(data.count, 'number') &&
    (data.params === undefined || (isObject(data.params) && Object.values(data.params).every(isScalar))) &&
    (data.models === undefined || (Array.isArray(data.models) && data.models.every((m) => typeof m === 'string'))) &&
    (type !== 'postProcessing' || OPERATIONS.includes(data.operation as string)) &&
    (type !== 'parameter' || typeof data.value === 'number') &&
    (data.inputCount === undefined || (Number.isInteger(data.inputCount) && (data.inputCount as number) <= 32));
  if (!valid) throw new Error(`Node ${id} has invalid data`);
  return node as unknown as FlareNode;
}

/**
 * Earlier versions gave every new Model Query node `temperature: 1`, the core
 * default. Next to a different value it would now be a conflict, so it is dropped.
 */
function dropOldDefaultTemperature(nodes: FlareNode[]): FlareNode[] {
  const temperatureOf = (node: FlareNode) =>
    node.type === 'modelQuery' ? (node.data as { temperature?: number }).temperature : undefined;
  if (!nodes.some((n) => (temperatureOf(n) ?? 1) !== 1)) return nodes;
  return nodes.map((node) => {
    if (temperatureOf(node) !== 1) return node;
    const data = { ...node.data } as Record<string, unknown>;
    delete data.temperature;
    return { ...node, data: data as unknown as FlareNode['data'] };
  });
}

/** Throws on a malformed graph. Nodes of removed types are dropped with their edges, and said so. */
export function checkGraph(
  nodes: unknown[],
  edges: unknown[]
): { nodes: FlareNode[]; edges: FlareEdge[]; notice?: string } {
  const kept = nodes.filter((n) => !(isObject(n) && REMOVED_TYPES.includes(n.type as string))).map(checkNode);
  const all = new Set(nodes.map((n) => (isObject(n) ? n.id : undefined)));
  const ids = new Set(kept.map((n) => n.id));
  const checkedEdges = edges.filter((edge) => {
    if (!isObject(edge) || typeof edge.id !== 'string' || !all.has(edge.source) || !all.has(edge.target)) {
      throw new Error('A connection refers to a missing node');
    }
    return ids.has(edge.source as string) && ids.has(edge.target as string);
  }) as FlareEdge[];
  const removed = nodes.length - kept.length;
  const notice =
    removed === 0
      ? undefined
      : removed === 1
        ? 'A nested command node is no longer supported and was removed, with its connections.'
        : `${removed} nested command nodes are no longer supported and were removed, with their connections.`;
  return { nodes: dropOldDefaultTemperature(kept), edges: checkedEdges, ...(notice ? { notice } : {}) };
}
