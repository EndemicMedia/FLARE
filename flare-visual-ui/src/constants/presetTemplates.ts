import type { WorkflowData } from '../utils/workflowPersistence';
import { DEFAULT_IMAGE_MODEL } from '../engine/imageGeneration';

export interface StoredTemplate {
  id: string;
  name: string;
  savedAt: string;
  workflow: WorkflowData;
}

// ---------------------------------------------------------------------------
// Prebuilt read-only example templates (hard-coded, never in localStorage)
// ---------------------------------------------------------------------------

export const PRESET_TEMPLATES: StoredTemplate[] = [
  {
    id: 'preset-vote',
    name: 'Multi-model vote',
    savedAt: '',
    workflow: {
      version: '1.0.0',
      nodes: [
        { id: 'pv-in',  type: 'textInput',      position: { x: 20, y: 320 }, data: { text: 'Enter your question', placeholder: 'Enter prompt...' } },
        { id: 'pv-m1',  type: 'modelQuery',      position: { x: 395, y: 40 }, data: { model: 'auto:fast', models: ['auto:fast'], temperature: 0.7 } },
        { id: 'pv-m2',  type: 'modelQuery',      position: { x: 395, y: 360 }, data: { model: 'auto:large',  models: ['auto:large'],  temperature: 0.7 } },
        { id: 'pv-m3',  type: 'modelQuery',      position: { x: 395, y: 680 }, data: { model: 'auto',  models: ['auto'],  temperature: 0.7 } },
        { id: 'pv-pp',  type: 'postProcessing',  position: { x: 782, y: 320 }, data: { operation: 'vote', inputCount: 3 } },
        { id: 'pv-out', type: 'output',           position: { x: 1158, y: 320 }, data: { displayMode: 'text', content: null } },
      ],
      edges: [
        { id: 'pve1', source: 'pv-in', sourceHandle: 'output', target: 'pv-m1', targetHandle: 'input' },
        { id: 'pve2', source: 'pv-in', sourceHandle: 'output', target: 'pv-m2', targetHandle: 'input' },
        { id: 'pve3', source: 'pv-in', sourceHandle: 'output', target: 'pv-m3', targetHandle: 'input' },
        { id: 'pve4', source: 'pv-m1', sourceHandle: 'output', target: 'pv-pp', targetHandle: 'input-0' },
        { id: 'pve5', source: 'pv-m2', sourceHandle: 'output', target: 'pv-pp', targetHandle: 'input-1' },
        { id: 'pve6', source: 'pv-m3', sourceHandle: 'output', target: 'pv-pp', targetHandle: 'input-2' },
        { id: 'pve7', source: 'pv-pp', sourceHandle: 'output', target: 'pv-out', targetHandle: 'input' },
      ],
    } as unknown as WorkflowData,
  },
  {
    id: 'preset-sum',
    name: 'Summarizer',
    savedAt: '',
    workflow: {
      version: '1.0.0',
      nodes: [
        { id: 'ps-in',  type: 'textInput',     position: { x: 20, y: 280 }, data: { text: 'Summarize this article: ...', placeholder: 'Enter prompt...' } },
        { id: 'ps-m1',  type: 'modelQuery',     position: { x: 395, y: 120 }, data: { model: 'auto:fast', models: ['auto:fast'], temperature: 0.7 } },
        { id: 'ps-m2',  type: 'modelQuery',     position: { x: 395, y: 440 }, data: { model: 'auto:large',  models: ['auto:large'],  temperature: 0.7 } },
        { id: 'ps-pp',  type: 'postProcessing', position: { x: 770, y: 280 }, data: { operation: 'sum', inputCount: 2 } },
        { id: 'ps-out', type: 'output',          position: { x: 1145, y: 280 }, data: { displayMode: 'text', content: null } },
      ],
      edges: [
        { id: 'pse1', source: 'ps-in', sourceHandle: 'output', target: 'ps-m1', targetHandle: 'input' },
        { id: 'pse2', source: 'ps-in', sourceHandle: 'output', target: 'ps-m2', targetHandle: 'input' },
        { id: 'pse3', source: 'ps-m1', sourceHandle: 'output', target: 'ps-pp', targetHandle: 'input-0' },
        { id: 'pse4', source: 'ps-m2', sourceHandle: 'output', target: 'ps-pp', targetHandle: 'input-1' },
        { id: 'pse5', source: 'ps-pp', sourceHandle: 'output', target: 'ps-out', targetHandle: 'input' },
      ],
    } as unknown as WorkflowData,
  },
  {
    id: 'preset-comb',
    name: 'Model comparison',
    savedAt: '',
    workflow: {
      version: '1.0.0',
      nodes: [
        { id: 'pc-in',  type: 'textInput',     position: { x: 20, y: 280 }, data: { text: 'Compare how different models answer this', placeholder: 'Enter prompt...' } },
        { id: 'pc-m1',  type: 'modelQuery',     position: { x: 395, y: 120 }, data: { model: 'auto:fast', models: ['auto:fast'], temperature: 0.7 } },
        { id: 'pc-m2',  type: 'modelQuery',     position: { x: 395, y: 440 }, data: { model: 'auto:large',  models: ['auto:large'],  temperature: 0.7 } },
        { id: 'pc-pp',  type: 'postProcessing', position: { x: 770, y: 280 }, data: { operation: 'comb', inputCount: 2 } },
        { id: 'pc-out', type: 'output',          position: { x: 1145, y: 280 }, data: { displayMode: 'text', content: null } },
      ],
      edges: [
        { id: 'pce1', source: 'pc-in', sourceHandle: 'output', target: 'pc-m1', targetHandle: 'input' },
        { id: 'pce2', source: 'pc-in', sourceHandle: 'output', target: 'pc-m2', targetHandle: 'input' },
        { id: 'pce3', source: 'pc-m1', sourceHandle: 'output', target: 'pc-pp', targetHandle: 'input-0' },
        { id: 'pce4', source: 'pc-m2', sourceHandle: 'output', target: 'pc-pp', targetHandle: 'input-1' },
        { id: 'pce5', source: 'pc-pp', sourceHandle: 'output', target: 'pc-out', targetHandle: 'input' },
      ],
    } as unknown as WorkflowData,
  },
  {
    id: 'preset-exp',
    name: 'Response expander',
    savedAt: '',
    workflow: {
      version: '1.0.0',
      nodes: [
        { id: 'pe-in',  type: 'textInput',     position: { x: 20, y: 280 }, data: { text: 'Expand on the topic of AI', placeholder: 'Enter prompt...' } },
        { id: 'pe-m1',  type: 'modelQuery',     position: { x: 395, y: 280 }, data: { model: 'auto:fast', models: ['auto:fast'], temperature: 0.9 } },
        { id: 'pe-pp',  type: 'postProcessing', position: { x: 770, y: 280 }, data: { operation: 'exp', inputCount: 1 } },
        { id: 'pe-out', type: 'output',          position: { x: 1145, y: 280 }, data: { displayMode: 'text', content: null } },
      ],
      edges: [
        { id: 'pee1', source: 'pe-in', sourceHandle: 'output', target: 'pe-m1', targetHandle: 'input' },
        { id: 'pee2', source: 'pe-m1', sourceHandle: 'output', target: 'pe-pp', targetHandle: 'input-0' },
        { id: 'pee3', source: 'pe-pp', sourceHandle: 'output', target: 'pe-out', targetHandle: 'input' },
      ],
    } as unknown as WorkflowData,
  },
  {
    id: 'preset-img',
    name: 'Image generator',
    savedAt: '',
    workflow: {
      version: '1.0.0',
      nodes: [
        { id: 'pi-in',  type: 'textInput',       position: { x: 20, y: 280 }, data: { text: 'A beautiful sunset over mountains', placeholder: 'Enter image prompt...' } },
        { id: 'pi-gen', type: 'imageGeneration',  position: { x: 458, y: 280 }, data: { model: DEFAULT_IMAGE_MODEL, width: 1024, height: 1024 } },
        { id: 'pi-out', type: 'output',            position: { x: 895, y: 280 }, data: { displayMode: 'text', content: null } },
      ],
      edges: [
        { id: 'pie1', source: 'pi-in',  target: 'pi-gen' },
        { id: 'pie2', source: 'pi-gen', sourceHandle: 'output', target: 'pi-out', targetHandle: 'input' },
      ],
    } as unknown as WorkflowData,
  },
];

