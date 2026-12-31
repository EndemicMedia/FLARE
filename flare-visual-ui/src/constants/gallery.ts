/**
 * The example gallery: the FLARE examples of @flare/core, and one image starter
 * (images are not part of the language).
 */
import { estimateCalls, examples } from '@flare/core';
import { parseFlareToGraph } from '../utils/flareToGraph';
import type { WorkflowData } from '../utils/workflowPersistence';
import { DEFAULT_IMAGE_MODEL } from '../engine/imageGeneration';

export interface GalleryEntry {
  id: string;
  title: string;
  category: string;
  description: string;
  /** The command, or for the image starter its prompt. */
  preview: string;
  /** The most model calls it makes; null for the image starter. */
  calls: number | null;
  /** A fresh graph for it. Throws when the command cannot be shown as one. */
  workflow: () => WorkflowData;
}

export interface StoredTemplate {
  id: string;
  name: string;
  savedAt: string;
  workflow: WorkflowData;
}

function commandWorkflow(command: string, prefix: string): WorkflowData {
  const graph = parseFlareToGraph(command, prefix);
  if (!graph.success) throw new Error(graph.error);
  return { version: '1.0.0', nodes: graph.nodes, edges: graph.edges };
}

const IMAGE_PROMPT = 'A beautiful sunset over mountains';

function imageWorkflow(): WorkflowData {
  return {
    version: '1.0.0',
    nodes: [
      { id: 'img-in', type: 'textInput', position: { x: 0, y: 80 }, data: { text: IMAGE_PROMPT, placeholder: 'Enter image prompt...' } },
      { id: 'img-gen', type: 'imageGeneration', position: { x: 440, y: 0 }, data: { model: DEFAULT_IMAGE_MODEL, width: 1024, height: 1024 } },
      { id: 'img-out', type: 'output', position: { x: 880, y: 60 }, data: { displayMode: 'text', content: null } },
    ],
    edges: [
      { id: 'img-e1', source: 'img-in', sourceHandle: 'output', target: 'img-gen', targetHandle: 'input' },
      { id: 'img-e2', source: 'img-gen', sourceHandle: 'output', target: 'img-out', targetHandle: 'input' },
    ],
  };
}

export const GALLERY: readonly GalleryEntry[] = [
  ...examples.map(
    ({ id, title, category, description, command }): GalleryEntry => ({
      id,
      title,
      category,
      description,
      preview: command,
      calls: estimateCalls(command).total,
      workflow: () => commandWorkflow(command, `ex-${id}`),
    })
  ),
  {
    id: 'image-starter',
    title: 'Image generator',
    category: 'Images',
    description: 'Describe a picture and generate it with an image model.',
    preview: IMAGE_PROMPT,
    calls: null,
    workflow: imageWorkflow,
  },
];

/** Entries of a category (all for null) that mention every word of the query. */
export function searchGallery(
  entries: readonly GalleryEntry[],
  query: string,
  category: string | null = null
): GalleryEntry[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return entries.filter((entry) => {
    if (category && entry.category !== category) return false;
    const text = [entry.title, entry.category, entry.description, entry.preview].join('\n').toLowerCase();
    return words.every((word) => text.includes(word));
  });
}
