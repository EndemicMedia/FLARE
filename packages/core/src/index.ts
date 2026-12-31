// Types
export type {
  ParsedFlareCommand,
  PostProcessingCommand,
  OperationSpec,
  Reference,
  FlareSpec,
  FlareSpecInput,
  FlareAst,
  FlareParamNode,
  Span,
} from './types/index.js';
export type { HttpClient, HttpResponse, RequestOptions } from './transport/types.js';
export type { FlareContext, ContextOptions } from './config/context.js';
export type { FlareCommandMatch } from './parser/index.js';
export type {
  FlareExecutionResult,
  RunOptions,
  FlareEvent,
  FlareDiagnostic,
  FlareDiagnosticCode,
  TraceEntry,
  RunUsage,
  CallEstimate,
  Limiter,
} from './core/index.js';
export type { ModelQueryResult, ModelQueryOptions, QueryMultipleOptions } from './models/index.js';
export type { OperationReport, OperationHooks, VoteChoice, DroppedAnswer } from './postProcessing/index.js';
export type { FlareParseErrorCode } from './parser/index.js';

// Parser
export {
  parseFlare,
  printFlare,
  toFlareSpec,
  FlareParseError,
  parseFlareCommand,
  validateParsedCommand,
  extractFlareCommands,
  extractAndParseFlareCommands,
  countFlareCommands,
  hasFlareCommands,
  replaceFlareCommandsInText,
  findFlareCommands,
  escapeFlarePrompt,
  unescapeFlarePrompt,
  patterns,
  defaults,
  postProcessingCommands,
  modelOperations,
  validation,
} from './parser/index.js';

// Transport
export { FetchHttpClient } from './transport/index.js';

// Relay client (also built as dist/relay-client.js for plain pages)
export * from './relay/index.js';

// Config
export { apiConfig, modelDefaults, runDefaults, postProcessingConfig, recoveryDefaults, stragglerDefaults, errorMessages } from './config/defaults.js';
export { createContext } from './config/context.js';

// Models
export { executeModelQuery } from './models/executeQuery.js';
export { queryMultipleModels } from './models/queryMultiple.js';
export { createAllowance } from './models/recover.js';
export type { Attempt, CallAllowance, RecoveryNotice, RecoveryPolicy } from './models/recover.js';

// Post-Processing
export {
  applyPostProcessing,
  applyVoting,
  applySummarization,
  applyCombination,
  applyDifference,
  applyExpansion,
  applyFiltering,
  calculateSimilarity,
  readChoice,
  normalizeAnswer,
} from './postProcessing/index.js';

// Core
export {
  executeFlareCommand,
  estimateCalls,
  createLimiter,
  FlareBudgetError,
  FlareStrictError,
  FlareReferenceError,
  planFlareDocument,
  executeFlareDocument,
  createMemoryCache,
} from './core/index.js';
export type {
  FlareReferenceErrorCode,
  PlannedCommand,
  DocumentCommandResult,
  FlareDocumentResult,
  DocumentOptions,
  AnswerCache,
  CachedAnswer,
  Escalation,
} from './core/index.js';
export type { Delta } from './models/recover.js';

// Examples
export { examples, advancedExamples, type FlareExample } from './examples/index.js';
