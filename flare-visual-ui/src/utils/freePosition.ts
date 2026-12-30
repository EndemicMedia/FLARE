import type { Node } from 'reactflow';

/** Sizes assumed until React Flow has measured a node. */
const WIDTH = 320;
const HEIGHT = 360;
const GAP = 40;

/** A spot in the column at `x` that no existing node covers: below all that reach into it. */
export function freePosition(nodes: Node[], x: number): { x: number; y: number } {
  const bottoms = nodes
    .filter((n) => n.position.x < x + WIDTH && n.position.x + (n.width ?? WIDTH) > x)
    .map((n) => n.position.y + (n.height ?? HEIGHT) + GAP);
  return { x, y: Math.max(100, ...bottoms) };
}
