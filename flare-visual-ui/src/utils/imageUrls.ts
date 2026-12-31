/**
 * Object URLs of generated images keep their blob alive until revoked. A URL is
 * revoked once neither the graph nor its undo/redo history shows it.
 */
import type { FlareNode } from '../types/nodes';

const held = new Set<string>();

export function holdImageUrl(url: string): void {
  held.add(url);
}

export function releaseImageUrls(graphs: { nodes: FlareNode[] }[]): void {
  const shown = new Set(
    graphs.flatMap((g) =>
      g.nodes.flatMap((n) => {
        const { imageUrl, imageUrls = [] } = n.data as { imageUrl?: string; imageUrls?: string[] };
        return [imageUrl, ...imageUrls];
      })
    )
  );
  held.forEach((url) => {
    if (shown.has(url)) return;
    URL.revokeObjectURL(url);
    held.delete(url);
  });
}
