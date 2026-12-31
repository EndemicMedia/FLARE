// START: setupInfoRoute function
/**
 * GET /api/info - API description and the limits in force.
 */
import { serverConfig } from './globals.js';
import { postProcessingCommands, modelOperations } from '../../packages/core/dist/index.js';

export function setupInfoRoute(app, config = serverConfig) {
  app.get('/api/info', (req, res) => {
    res.json({
      name: 'FLARE API',
      version: '2.0.0',
      description: 'Multi-model AI orchestration system with post-processing capabilities',
      endpoints: [
        {
          method: 'POST',
          path: '/process-flare',
          description: 'Run one command (command or spec, options, stream for server-sent events)',
          example: '{ "command": "{ flare model:auto temp:0.7 `Write a haiku about AI` }" }'
        },
        { method: 'POST', path: '/process-text', description: 'Replace FLARE commands embedded in a text' },
        { method: 'POST', path: '/parse-flare', description: 'Validate and parse a command without running it' },
        { method: 'POST', path: '/estimate', description: 'Most model calls of a command, spec or text' },
        { method: 'POST', path: '/generate-image', description: 'Generate images with a relay media job' },
        { method: 'GET', path: '/models', description: 'Text models of the relay' },
        { method: 'GET', path: '/media-models', description: 'Image and audio models of the relay' },
        { method: 'GET', path: '/examples', description: 'Example commands' },
        { method: 'GET', path: '/health', description: 'Health check endpoint' },
        { method: 'GET', path: '/api/info', description: 'API information and documentation' }
      ],
      supportedCommands: [...postProcessingCommands],
      // Operations that call a model and so take one, as in vote:auto:large.
      modelCommands: [...modelOperations],
      parameters: {
        model: 'Comma-separated model ids; auto when omitted',
        temp: '0 to 2; 1 is sent when omitted',
        max: 'Most tokens of an answer (max_tokens)',
        system: 'System prompt, as a backtick string',
        strict: 'A failed operation is an error instead of a fallback',
        exact: 'Only the models named in the command are asked',
        let: 'Name the result, for {$name} in other commands of a /process-text document',
        first: 'Models asked before the listed ones: two that may agree, or one with check',
        check: 'Model that accepts or rejects the answer of first'
      },
      // Routing aliases; any model id the relay offers is accepted (GET /models).
      supportedModels: ['auto', 'auto:fast', 'auto:large'],
      postProcessing: {
        sum: 'Summarize multiple responses',
        vote: 'A judge picks one response, returned unchanged',
        comb: 'Combine responses without summarizing',
        diff: 'Analyze differences between responses',
        exp: 'Expand responses with additional detail',
        filter: 'Drop very short and near-duplicate responses',
        majority: 'The answer most models gave, without a judge'
      },
      requestFields: {
        variables: 'Values of {$name} for /process-flare',
        'options.stragglers': 'false to wait for every model, or { quorum, graceMs }',
        'options.cache': 'true to reuse candidate answers of the same model, prompt and settings'
      },
      limits: {
        bodySize: config.bodyLimit,
        commandsPerDocument: config.maxCommandsPerDocument,
        callsPerCommand: config.maxCallsPerCommand,
        callsPerRequest: config.maxCallsPerRequest,
        concurrencyPerRequest: config.concurrency,
        requestTimeoutMs: config.requestTimeoutMs,
        imageTimeoutMs: config.imageTimeoutMs,
        imagesPerRequest: config.maxImageCount
      },
      examples: [
        '{ flare `Explain quantum computing` }',
        '{ flare model:auto:fast,auto:large temp:0.5 vote `Best programming language?` }',
        '{ flare model:auto,auto max:600 system:`Be brief.` sum `Benefits of renewable energy` }'
      ]
    });
  });
}
// END: setupInfoRoute function
