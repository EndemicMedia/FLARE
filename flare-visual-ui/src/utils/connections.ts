/**
 * Which nodes take no part in a run, and how a node added from the toolbar is
 * wired when there is only one sensible way.
 */
import type { FlareNode, PostProcessingNodeData } from '../types/nodes';
import type { FlareEdge } from '../types/edges';

/** Nodes no run would reach: nothing is asked of them and nothing shows in them. */
export function unconnectedNodes(nodes: FlareNode[], edges: FlareEdge[]): Set<string> {
  const ids = new Set(nodes.map((n) => n.id));
  const reached = new Set(
    nodes.filter((n) => n.type === 'textInput' || n.type === 'imageGeneration').map((n) => n.id)
  );
  const queue = [...reached];
  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const edge of edges) {
      if (edge.source !== current || !ids.has(edge.target) || reached.has(edge.target)) continue;
      reached.add(edge.target);
      queue.push(edge.target);
    }
  }
  const loose = (node: FlareNode) => {
    switch (node.type) {
      case 'imageGeneration':
        return false;
      case 'textInput':
        return !edges.some((e) => e.source === node.id && ids.has(e.target));
      case 'parameter':
        return !edges.some(
          (e) => (e.source === node.id && reached.has(e.target)) || (e.target === node.id && reached.has(e.source))
        );
      default:
        return !reached.has(node.id);
    }
  };
  return new Set(nodes.filter(loose).map((n) => n.id));
}

/** The first input of an operation that nothing is connected to. */
export function freeInput(edges: FlareEdge[], targetId: string): number {
  const used = new Set(edges.filter((e) => e.target === targetId).map((e) => e.targetHandle));
  let index = 0;
  while (used.has(`input-${index}`)) index++;
  return index;
}

/**
 * The graph with `node` added and connected. Nothing is connected when there is
 * more than one way to do it: the node is then marked as not connected.
 */
export function connectNewNode(
  node: FlareNode,
  nodes: FlareNode[],
  edges: FlareEdge[]
): { nodes: FlareNode[]; edges: FlareEdge[] } {
  let allNodes = [...nodes, node];
  const allEdges = [...edges];
  const connect = (source: string, target: string) => {
    const operation = allNodes.find((n) => n.id === target)?.type === 'postProcessing';
    const targetHandle = operation ? `input-${freeInput(allEdges, target)}` : 'input';
    allEdges.push({ id: `${source}--${target}`, source, sourceHandle: 'output', target, targetHandle });
    if (!operation) return;
    const needed = allEdges.filter((e) => e.target === target).length;
    allNodes = allNodes.map((n) => {
      const current = (n.data as PostProcessingNodeData).inputCount ?? 2;
      return n.id === target && needed > current ? { ...n, data: { ...n.data, inputCount: needed } } : n;
    });
  };

  const of = (type: FlareNode['type']) => nodes.filter((n) => n.type === type);
  const typeOf = (id: string) => nodes.find((n) => n.id === id)?.type;
  const sourcesOf = (id: string) => edges.filter((e) => e.target === id).map((e) => typeOf(e.source));
  const leadsNowhere = (n: FlareNode) => !edges.some((e) => e.source === n.id);
  /** Models that are asked but whose answer goes nowhere. */
  const looseModels = () =>
    of('modelQuery').filter((n) => leadsNowhere(n) && sourcesOf(n.id).includes('textInput'));
  const prompts = of('textInput');
  const operations = of('postProcessing');
  const outputs = of('output');

  switch (node.type) {
    case 'textInput':
      if (prompts.length === 0) {
        for (const model of of('modelQuery')) if (sourcesOf(model.id).length === 0) connect(node.id, model.id);
      }
      break;
    case 'modelQuery': {
      if (prompts.length !== 1) break;
      const first = operations.filter((n) => !sourcesOf(n.id).includes('postProcessing'));
      const target =
        operations.length > 0
          ? first.length === 1 ? first[0] : null
          : outputs.length === 1 && !sourcesOf(outputs[0].id).includes('imageGeneration') ? outputs[0] : undefined;
      // With several places the answer could go, the choice is the user's.
      if (target === null || (operations.length === 0 && outputs.length > 1)) break;
      connect(prompts[0].id, node.id);
      if (target) connect(node.id, target.id);
      break;
    }
    case 'postProcessing': {
      const models = looseModels();
      if (prompts.length !== 1 || models.length === 0) break;
      for (const model of models) connect(model.id, node.id);
      const empty = outputs.filter((n) => sourcesOf(n.id).length === 0);
      if (empty.length === 1) connect(node.id, empty[0].id);
      break;
    }
    case 'output': {
      if (prompts.length !== 1) break;
      const ends = operations.filter((n) => leadsNowhere(n) && sourcesOf(n.id).length > 0);
      if (ends.length === 1) connect(ends[0].id, node.id);
      else if (operations.length === 0) for (const model of looseModels()) connect(model.id, node.id);
      break;
    }
  }
  return { nodes: allNodes, edges: allEdges };
}
