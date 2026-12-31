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
    /** How long the relay may stay silent, before the headers or within a stream. */
    timeout: 180000,
  },
  retry: {
    attempts: 3,
    baseDelayMs: 1000,
    maxDelayMs: 30000,
  },
} as const;

/**
 * What happens when a call ends without a usable answer (empty, cut off, timed
 * out, broken stream, upstream failure): the same model is asked again with more
 * room, then other models. See docs/LANGUAGE.md, "Recovery".
 */
export const recoveryDefaults = {
  /** Asks of one call, the first included. 1 switches recovery off. */
  maxAttempts: 6,
  /**
   * Tried in this order after the listed model, which is skipped here. Chosen by
   * asking the relay which answer the judge and long-answer tasks quickly.
   */
  fallbackModels: [
    'auto:fast',
    'claude-haiku-5-5',
    'kimi-k3.2-flash',
    'mimo-v2.6-flash',
    'workers-ai/@cf/openai/gpt-oss-120b',
  ] as readonly string[],
  /**
   * `max_tokens` of the second and third try. Every model tested accepts the
   * first; most accept the second, and a refusal moves on to another model.
   */
  maxTokens: [16_000, 65_536] as readonly number[],
  /** Silence limit of every ask after the first. */
  timeoutMs: 300_000,
  /** No ask starts or goes on this long after the run began. */
  maxDurationMs: 10 * 60_000,
  /** Longest one ask may take in all, the first included. */
  askTimeoutMs: 5 * 60_000,
  /** Time kept for each operation that calls a model; in all at most half of `maxDurationMs`. */
  operationReserveMs: 2 * 60_000,
  /** Judges `vote` may ask when a reply names no answer, the first included. */
  maxJudges: 3,
} as const;

/**
 * When a `vote`, `sum` or `exp` stops waiting for the last models: once most have
 * answered, the rest get half as long again as that took, within these bounds.
 */
export const stragglerDefaults = {
  minGraceMs: 15_000,
  maxGraceMs: 60_000,
  graceRatio: 0.5,
} as const;

export const modelDefaults = {
  temperature: 0.7,
} as const;

/** Limits of one run, unless the caller sets others. */
export const runDefaults = {
  maxCalls: 20,
  /** Over all commands of one document. */
  maxDocumentCalls: 60,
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
  check: {
    prompt: `You are checking an answer. Reply with only YES if it is correct and complete, otherwise NO.\n\n`,
    temperature: 0.3,
  },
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
