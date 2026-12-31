/**
 * Post-processing operations available in FLARE
 * Based on parser globals configuration
 */

export interface PostProcessingOperation {
  id: string;
  name: string;
  description: string;
  requiresMultipleModels: boolean;
  /** Name of the icon the editor draws. */
  icon: string;
  color: string;
}

export const POST_PROCESSING_OPERATIONS: PostProcessingOperation[] = [
  {
    id: 'sum',
    name: 'Summarize',
    description: 'A model writes one summary of the answers',
    requiresMultipleModels: false,
    icon: 'align-left',
    color: '#c2255c'
  },
  {
    id: 'vote',
    name: 'Vote',
    description: 'A judge model picks the best answer, which is returned unchanged',
    requiresMultipleModels: true,
    icon: 'award',
    color: '#c2255c'
  },
  {
    id: 'majority',
    name: 'Majority',
    description: 'Takes the short answer that more than half of the models gave, without a judge',
    requiresMultipleModels: true,
    icon: 'check-circle',
    color: '#c2255c'
  },
  {
    id: 'comb',
    name: 'Combine',
    description: 'Combine all responses with separators',
    requiresMultipleModels: true,
    icon: 'layers',
    color: '#c2255c'
  },
  {
    id: 'diff',
    name: 'Difference',
    description: 'A model describes how the answers differ',
    requiresMultipleModels: true,
    icon: 'columns',
    color: '#c2255c'
  },
  {
    id: 'exp',
    name: 'Expand',
    description: 'A model expands the first answer, using the others as context',
    requiresMultipleModels: false,
    icon: 'maximize',
    color: '#c2255c'
  },
  {
    id: 'filter',
    name: 'Filter',
    description: 'Removes very short and near-duplicate answers. It does not judge quality',
    requiresMultipleModels: true,
    icon: 'filter',
    color: '#c2255c'
  }
];

export const getOperationById = (id: string): PostProcessingOperation | undefined => {
  return POST_PROCESSING_OPERATIONS.find(op => op.id === id);
};

export const getOperationColor = (id: string): string => {
  const operation = getOperationById(id);
  return operation?.color || '#95a5a6';
};

export const operationRequiresMultipleModels = (id: string): boolean => {
  const operation = getOperationById(id);
  return operation?.requiresMultipleModels ?? false;
};
