/** The most model calls a run can make, known before any request. */
import { estimateCalls, findFlareCommands } from '@flare/core';
import type { FlareNode } from '../types/nodes';
import type { FlareEdge } from '../types/edges';
import { compileGraphToFlare } from './graphToFlare';
import { imageCount } from '../engine/imageGeneration';

export interface RunEstimate {
  /** All commands together. */
  calls: number;
  /** The command that needs most: the limit is per command. */
  largest: number;
  commands: number;
  images: number;
}

/** Null when the graph, or the typed command not yet applied, cannot run. */
export function estimateRun(nodes: FlareNode[], edges: FlareEdge[], draft: string | null = null): RunEstimate | null {
  const images = nodes
    .filter((n) => n.type === 'imageGeneration')
    .reduce((sum, n) => sum + imageCount((n.data as { count?: number }).count), 0);
  try {
    let texts: string[] = [];
    if (draft !== null) {
      texts = findFlareCommands(draft).map((match) => match.text);
      if (texts.length === 0) return null;
    } else if (nodes.some((n) => n.type === 'modelQuery')) {
      const compiled = compileGraphToFlare(nodes, edges);
      if (!compiled.success) return null;
      texts = compiled.workflows.map((w) => w.text);
    }
    if (texts.length === 0 && images === 0) return null;
    const totals = texts.map((text) => estimateCalls(text).total);
    return {
      calls: totals.reduce((sum, n) => sum + n, 0),
      largest: Math.max(0, ...totals),
      commands: totals.length,
      images,
    };
  } catch {
    return null;
  }
}
