/**
 * Shared configuration defaults for the FLARE engine.
 */

export const apiConfig = {
  relay: {
    baseUrl: 'https://llm.endemicmedia.com',
    chatEndpoint: '/v1/chat/completions',
    defaultModel: 'auto',
    /** Seconds instead of the minutes `auto` can take on a shared GPU. */
    imageModel: 'workers-ai/@cf/black-forest-labs/flux-1-schnell',
    timeout: 120000,
  },
  retry: {
    attempts: 3,
    baseDelayMs: 1000,
    maxDelayMs: 30000,
  },
} as const;

export const modelDefaults = {
  temperature: 0.7,
} as const;

/** Limits of one run, unless the caller sets others. */
export const runDefaults = {
  maxCalls: 20,
  concurrency: 4,
} as const;

export const postProcessingConfig = {
  voting: {
    prompt: `You are judging answers. Reply with only the number of the best response, for example: 2. Do not copy the response and do not add anything else.\n\n`,
    temperature: 0.3,
  },
  summarization: {
    prompt: `Please provide a concise summary that combines and consolidates the following responses into a single, coherent response:\n\n`,
    temperature: 0.5,
  },
  difference: { temperature: 0.5 },
  expansion: { temperature: 0.7 },
  filter: { minLength: 20, maxSimilarity: 0.9 },
  combination: {
    separator: '\n\n---\n\n',
    header: 'Combined responses from multiple models:',
  },
} as const;

export const errorMessages = {
  noModels: 'At least one model must be specified',
  emptyPrompt: 'Prompt cannot be empty',
  networkError: 'Network error while communicating with API',
  invalidResponse: 'Received invalid response from API',
  rateLimitError: 'Rate limit exceeded, please try again later',
} as const;
