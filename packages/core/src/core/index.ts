export { executeFlareCommand, type FlareExecutionResult } from './executeFlareCommand.js';
export { estimateCalls, type CallEstimate } from './estimate.js';
export { createLimiter, type Limiter } from './limiter.js';
export { FlareBudgetError, FlareStrictError } from './errors.js';
export type {
  RunOptions,
  FlareEvent,
  FlareDiagnostic,
  FlareDiagnosticCode,
  TraceEntry,
  RunUsage,
} from './types.js';
export { FlareReferenceError, type FlareReferenceErrorCode } from './errors.js';
export { planFlareDocument, executeFlareDocument } from './document.js';
export type { PlannedCommand, DocumentCommandResult, FlareDocumentResult, DocumentOptions } from './document.js';
export { createMemoryCache, type AnswerCache, type CachedAnswer } from './cache.js';
export type { Escalation } from './types.js';
