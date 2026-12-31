/** The names users see; internal type ids stay out of messages. */
const NAMES: Record<string, string> = {
  textInput: 'Prompt',
  modelQuery: 'Model',
  parameter: 'Temperature',
  postProcessing: 'Operation',
  output: 'Output',
  imageGeneration: 'Image',
};

export const nodeTypeName = (type: string | undefined): string => NAMES[type ?? ''] ?? 'Node';
