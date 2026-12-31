/**
 * Auto Layout Utility using Dagre
 * 
 * Automatically arranges nodes in a tree/hierarchical layout
 */

import dagre from 'dagre';
import type { Node, Edge } from 'reactflow';

const NODE_WIDTH = 300;
const NODE_WIDTHS: Record<string, number> = { textInput: 310, modelQuery: 290, postProcessing: 310, output: 420 };
/** Heights assumed until React Flow has measured a node. */
const NODE_HEIGHTS: Record<string, number> = {
    textInput: 230,
    modelQuery: 250,
    postProcessing: 430,
    output: 300,
    imageGeneration: 420,
};

const sizeOf = (node: Node) => ({
    width: node.width ?? NODE_WIDTHS[node.type ?? ''] ?? NODE_WIDTH,
    height: node.height ?? NODE_HEIGHTS[node.type ?? ''] ?? 250,
});

export interface LayoutOptions {
    direction?: 'TB' | 'LR' | 'BT' | 'RL'; // Top-Bottom, Left-Right, etc.
    nodeSpacing?: number;
    rankSpacing?: number;
}

/**
 * Apply Dagre layout algorithm to nodes
 */
export function getLayoutedElements<N extends Node, E extends Edge>(
    nodes: N[],
    edges: E[],
    options: LayoutOptions = {}
): { nodes: N[]; edges: E[] } {
    const {
        direction = 'LR', // Left to Right by default
        nodeSpacing = 50,
        rankSpacing = 150,
    } = options;

    const dagreGraph = new dagre.graphlib.Graph();
    dagreGraph.setDefaultEdgeLabel(() => ({}));

    // Configure graph layout
    dagreGraph.setGraph({
        rankdir: direction,
        nodesep: nodeSpacing,
        ranksep: rankSpacing,
    });

    // Add nodes to dagre graph
    nodes.forEach((node) => {
        dagreGraph.setNode(node.id, sizeOf(node));
    });

    // Add edges to dagre graph
    edges.forEach((edge) => {
        dagreGraph.setEdge(edge.source, edge.target);
    });

    // Calculate layout
    dagre.layout(dagreGraph);

    // Apply calculated positions to nodes
    const layoutedNodes = nodes.map((node) => {
        const nodeWithPosition = dagreGraph.node(node.id);

        return {
            ...node,
            position: {
                // Center the node at the calculated position
                x: nodeWithPosition.x - sizeOf(node).width / 2,
                y: nodeWithPosition.y - sizeOf(node).height / 2,
            },
        };
    });

    return { nodes: layoutedNodes, edges };
}
