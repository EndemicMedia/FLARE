/** The names users see; internal type ids stay out of messages. */
const NAMES: Record<string, string> = {
  textInput: 'Text Input',
  modelQuery: 'Model Query',
  parameter: 'Temperature',
  postProcessing: 'Post-Processing',
  output: 'Output',
  imageGeneration: 'Generate Image',
  flareCommand: 'Nested Workflow',
};

export const nodeTypeName = (type: string | undefined): string => NAMES[type ?? ''] ?? 'Node';
