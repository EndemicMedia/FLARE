// START: setupInfoRoute function
/**
 * GET /api/info - API description.
 */
export function setupInfoRoute(app) {
  app.get('/api/info', (req, res) => {
    res.json({
      name: 'FLARE API',
      version: '2.0.0',
      description: 'Multi-model AI orchestration system with post-processing capabilities',
      endpoints: [
        {
          method: 'POST',
          path: '/process-flare',
          description: 'Process one FLARE command',
          example: '{ "command": "{ flare model:auto temp:0.7 `Write a haiku about AI` }" }'
        },
        { method: 'POST', path: '/process-text', description: 'Replace FLARE commands embedded in a text' },
        { method: 'POST', path: '/parse-flare', description: 'Validate and parse a command without running it' },
        { method: 'POST', path: '/generate-image', description: 'Generate images with a relay media job' },
        { method: 'GET', path: '/health', description: 'Health check endpoint' },
        { method: 'GET', path: '/api/info', description: 'API information and documentation' }
      ],
      supportedCommands: ['sum', 'vote', 'comb', 'diff', 'exp', 'filter'],
      // Routing aliases; any model id the relay offers is accepted.
      supportedModels: ['auto', 'auto:fast', 'auto:large'],
      postProcessing: {
        sum: 'Summarize multiple responses',
        vote: 'Select best response via voting',
        comb: 'Combine responses without summarizing',
        diff: 'Analyze differences between responses',
        exp: 'Expand responses with additional detail',
        filter: 'Filter out low-quality responses'
      },
      examples: [
        '{ flare model:auto `Explain quantum computing` }',
        '{ flare model:auto:fast,auto:large temp:0.5 vote `Best programming language?` }',
        '{ flare model:auto temp:0.8 sum `Benefits of renewable energy` }'
      ]
    });
  });
}
// END: setupInfoRoute function
