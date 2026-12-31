import type { WorkflowData } from '../utils/workflowPersistence';

/** Shown on a first visit: two models and a vote. */
export function demoWorkflow(): WorkflowData {
  const model = (id: string, name: string, y: number) => ({
    id,
    type: 'modelQuery' as const,
    position: { x: 380, y },
    data: { model: name, models: [name] },
  });
  const edge = (source: string, target: string, targetHandle: string) => ({
    id: `${source}--${target}`,
    source,
    sourceHandle: 'output',
    target,
    targetHandle,
  });
  return {
    version: '1.0.0',
    nodes: [
      {
        id: 'input-1',
        type: 'textInput',
        position: { x: 20, y: 250 },
        data: { text: 'Explain quantum computing in simple terms', placeholder: 'Enter your prompt...', temperature: 0.7 },
      },
      model('model-1', 'auto:fast', 40),
      model('model-2', 'auto:large', 420),
      { id: 'vote-1', type: 'postProcessing', position: { x: 780, y: 200 }, data: { operation: 'vote', inputCount: 2 } },
      { id: 'output-1', type: 'output', position: { x: 1140, y: 230 }, data: { displayMode: 'markdown', content: null } },
    ],
    edges: [
      edge('input-1', 'model-1', 'input'),
      edge('input-1', 'model-2', 'input'),
      edge('model-1', 'vote-1', 'input-0'),
      edge('model-2', 'vote-1', 'input-1'),
      edge('vote-1', 'output-1', 'input'),
    ],
  };
}
