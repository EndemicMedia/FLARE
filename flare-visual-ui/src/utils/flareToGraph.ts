/**
 * FLARE-to-graph: builds nodes from command text using the core parser.
 */
import { findFlareCommands, FlareParseError, parseFlare, type FlareSpec } from '@flare/core';
import { writeReferences } from './references';
import type { FlareNode, TextInputNodeData } from '../types/nodes';
import type { FlareEdge } from '../types/edges';
import { getLayoutedElements } from './autoLayout';

export interface ParseResult {
  success: boolean;
  nodes: FlareNode[];
  edges: FlareEdge[];
  error?: string;
  /** Where the error is in the text, when the parser knows. */
  position?: { start: number; end: number; line: number; column: number };
}

/** Offsets of an error in one command, moved to where that command is in the whole text. */
function positionIn(text: string, error: unknown, offset: number): ParseResult['position'] {
  if (!(error instanceof FlareParseError) || (error.start === 0 && error.end === 0)) return undefined;
  const start = offset + error.start;
  const lines = text.slice(0, start).split('\n');
  return { start, end: offset + error.end, line: lines.length, column: lines[lines.length - 1].length + 1 };
}

/** Parse one or more FLARE commands, one sub-graph each. */
export function parseFlareToGraph(text: string, idPrefix = 'syn'): ParseResult {
  let offset = 0;
  try {
    const matches = findFlareCommands(text);
    // Anything that is not a command is an error; the parser says why.
    let end = 0;
    for (const match of [...matches, { start: text.length, end: text.length }]) {
      const between = text.slice(end, match.start);
      if (between.trim()) {
        offset = end;
        parseFlare(between);
        throw new Error('Only FLARE commands can be applied: remove the other text.');
      }
      end = match.end;
    }
    if (matches.length === 0) parseFlare(text);

    const nodes: FlareNode[] = [];
    const edges: FlareEdge[] = [];
    matches.forEach((match, index) => {
      offset = match.start;
      addCommand(parseFlare(match.text), `${idPrefix}-${index}`, nodes, edges);
    });

    const laidOut = getLayoutedElements(nodes, edges);
    return { success: true, ...laidOut };
  } catch (error) {
    return {
      success: false,
      nodes: [],
      edges: [],
      error: error instanceof Error ? error.message : String(error),
      position: positionIn(text, error, offset),
    };
  }
}

function addCommand(spec: FlareSpec, prefix: string, nodes: FlareNode[], edges: FlareEdge[]): void {
  const connect = (source: string, target: string, targetHandle: string) =>
    edges.push({ id: `${source}--${target}`, source, sourceHandle: 'output', target, targetHandle });
  const position = { x: 0, y: 0 };

  const inputId = `${prefix}-input`;
  const data: TextInputNodeData = {
    text: writeReferences(spec.prompt, spec.refs),
    placeholder: 'Enter your prompt...',
    ...(spec.temp === undefined ? {} : { temperature: spec.temp }),
    ...(spec.maxTokens === undefined ? {} : { maxTokens: spec.maxTokens }),
    ...(spec.system === undefined ? {} : { system: writeReferences(spec.system, spec.refs, 'system') }),
    ...(spec.name === undefined ? {} : { name: spec.name }),
    ...(spec.first ? { first: spec.first } : {}),
    ...(spec.check === undefined ? {} : { check: spec.check }),
    ...(spec.strict ? { strict: true } : {}),
    ...(spec.exact ? { exact: true } : {}),
  };
  nodes.push({ id: inputId, type: 'textInput', position, data });

  let last = spec.model.map((model, i) => {
    const id = `${prefix}-model-${i}`;
    nodes.push({ id, type: 'modelQuery', position, data: { model, models: [model] } });
    connect(inputId, id, 'input');
    return id;
  });

  spec.operations.forEach(({ name, model }, i) => {
    const id = `${prefix}-post-${i}`;
    nodes.push({
      id,
      type: 'postProcessing',
      position,
      data: { operation: name, inputCount: i === 0 ? Math.max(2, last.length) : 1, ...(model ? { model } : {}) },
    });
    last.forEach((source, j) => connect(source, id, `input-${j}`));
    last = [id];
  });

  const outputId = `${prefix}-output`;
  nodes.push({ id: outputId, type: 'output', position, data: { displayMode: 'markdown', content: null } });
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
