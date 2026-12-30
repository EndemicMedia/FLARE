/**
 * FLARE-to-graph: builds nodes from command text using the core parser.
 */
import { findFlareCommands, parseFlareCommand, validateParsedCommand, type ParsedFlareCommand } from '@flare/core';
import type { FlareNode, PostProcessingNodeData } from '../types/nodes';
import type { FlareEdge } from '../types/edges';
import { getLayoutedElements } from './autoLayout';

export interface ParseResult {
  success: boolean;
  nodes: FlareNode[];
  edges: FlareEdge[];
  error?: string;
}

/** Parse one or more FLARE commands, one sub-graph each. */
export function parseFlareToGraph(text: string, idPrefix = 'syn'): ParseResult {
  try {
    const matches = findFlareCommands(text);
    let rest = text;
    for (const match of [...matches].reverse()) rest = rest.slice(0, match.start) + rest.slice(match.end);
    // Anything that is not a command is an error; the parser says why.
    if (matches.length === 0 || rest.trim()) parseFlareCommand(matches.length === 0 ? text.trim() : rest.trim());

    const nodes: FlareNode[] = [];
    const edges: FlareEdge[] = [];
    matches.forEach((match, index) => {
      const parsed = parseFlareCommand(match.text);
      validateParsedCommand(parsed);
      // The parser fills in a default; keep "no temperature" as no temperature.
      const outsidePrompt = match.text.replace(/`(\\.|[^`\\])*`/g, '');
      const temperature = /\stemp(erature)?:/.test(outsidePrompt) ? parsed.temp : undefined;
      addCommand(parsed, temperature, `${idPrefix}-${index}`, nodes, edges);
    });

    const laidOut = getLayoutedElements(nodes, edges);
    return { success: true, ...laidOut };
  } catch (error) {
    return { success: false, nodes: [], edges: [], error: error instanceof Error ? error.message : String(error) };
  }
}

function addCommand(parsed: ParsedFlareCommand, temperature: number | undefined, prefix: string, nodes: FlareNode[], edges: FlareEdge[]): void {
  const connect = (source: string, target: string, targetHandle: string) =>
    edges.push({ id: `${source}--${target}`, source, sourceHandle: 'output', target, targetHandle });
  const position = { x: 0, y: 0 };

  const inputId = `${prefix}-input`;
  nodes.push({ id: inputId, type: 'textInput', position, data: { text: parsed.command, placeholder: 'Enter your prompt...' } });

  let last = parsed.model.map((model, i) => {
    const id = `${prefix}-model-${i}`;
    nodes.push({ id, type: 'modelQuery', position, data: { model, models: [model], ...(temperature === undefined ? {} : { temperature }) } });
    connect(inputId, id, 'input');
    return id;
  });

  parsed.postProcessing.forEach((operation, i) => {
    const id = `${prefix}-post-${i}`;
    const model = parsed[`${operation}_model`] as string | undefined;
    nodes.push({
      id,
      type: 'postProcessing',
      position,
      data: {
        operation: operation as PostProcessingNodeData['operation'],
        inputCount: i === 0 ? Math.max(2, last.length) : 1,
        ...(model ? { model } : {}),
      },
    });
    last.forEach((source, j) => connect(source, id, `input-${j}`));
    last = [id];
  });

  const outputId = `${prefix}-output`;
  nodes.push({ id: outputId, type: 'output', position, data: { displayMode: 'text', content: null } });
  last.forEach((source) => connect(source, outputId, 'input'));
}

/**
 * Replace the text workflows of a graph with parsed ones, keeping image
 * generation nodes together with their own inputs and outputs.
 */
export function mergeParsedGraph(
  current: { nodes: FlareNode[]; edges: FlareEdge[] },
  parsed: { nodes: FlareNode[]; edges: FlareEdge[] }
): { nodes: FlareNode[]; edges: FlareEdge[] } {
  const images = new Set(current.nodes.filter((n) => n.type === 'imageGeneration').map((n) => n.id));
  const keep = new Set(images);
  for (const node of current.nodes) {
    const out = current.edges.filter((e) => e.source === node.id);
    if (node.type === 'textInput' && out.length > 0 && out.every((e) => images.has(e.target))) keep.add(node.id);
    if (node.type === 'output' && current.edges.some((e) => e.target === node.id && images.has(e.source))) keep.add(node.id);
  }
  const bottom = Math.max(0, ...parsed.nodes.map((n) => n.position.y)) + 300;
  return {
    nodes: [
      ...parsed.nodes,
      ...current.nodes.filter((n) => keep.has(n.id)).map((n) => ({ ...n, position: { ...n.position, y: Math.max(n.position.y, bottom) } })),
    ],
    edges: [...parsed.edges, ...current.edges.filter((e) => keep.has(e.source) && keep.has(e.target))],
  };
}

export { validateFlareCommand } from './graphToFlare';
