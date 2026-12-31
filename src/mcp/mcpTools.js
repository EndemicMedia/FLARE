// START: MCP tool definitions
import { modelOperations, postProcessingCommands } from '../../packages/core/dist/index.js';

const text = (description) => ({ type: 'string', description });

export const mcpTools = [
  {
    name: 'flare_panel',
    description: 'Ask several models the same self-contained question in parallel and reduce their '
      + 'answers to one. Good for reviews, risk lists, second opinions and choosing between options. '
      + 'The models see only what you send: no files, no tools, no web. Do not use it for easy questions.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: text('The whole question, with everything needed to answer it'),
        models: {
          type: 'array', items: { type: 'string' }, minItems: 1,
          description: 'Model ids (see flare_models). Default: auto, auto:fast, auto:large'
        },
        operation: {
          type: 'string', enum: [...postProcessingCommands, 'none'],
          description: 'How the answers are reduced. sum (default) merges, vote picks one unchanged, '
            + 'diff lists disagreements, majority counts equal short answers, none returns all'
        },
        judge: text(`Model of the operation, for ${[...modelOperations].join(', ')}`),
        system: text('System prompt for the panel'),
        max_tokens: { type: 'integer', minimum: 1, description: 'Most tokens of an answer' },
        temperature: { type: 'number', minimum: 0, maximum: 2 },
        exact: { type: 'boolean', description: 'Ask no model other than those named' }
      },
      required: ['prompt'],
      additionalProperties: false
    }
  },
  {
    name: 'flare_run',
    description: 'Run a FLARE command such as { flare model:auto,auto:large vote `Question` }, '
      + 'or every command inside a longer text.',
    inputSchema: {
      type: 'object',
      properties: {
        command: text('A FLARE command, or a text holding commands'),
        variables: {
          type: 'object', additionalProperties: { type: 'string' },
          description: 'Values of {$name} in a single command, inserted as plain text'
        }
      },
      required: ['command'],
      additionalProperties: false
    }
  },
  {
    name: 'flare_models',
    description: 'The model ids that can be asked.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  }
];
// END: MCP tool definitions
