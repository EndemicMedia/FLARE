/**
 * Errors of a run that are not parse errors or relay errors.
 */
import { FlareApiError, type FlareApiErrorInit } from '../relay/errors.js';
import type { OperationReport } from '../postProcessing/index.js';
import type { PostProcessingCommand } from '../types/index.js';

/** The command could make more calls than allowed. Thrown before any request. */
export class FlareBudgetError extends Error {
  code: 'budget_exceeded';
  estimate: number;
  maxCalls: number;

  constructor(estimate: number, maxCalls: number) {
    super(`This command can make ${estimate} model calls, more than the limit of ${maxCalls} per run`);
    this.name = 'FlareBudgetError';
    this.code = 'budget_exceeded';
    this.estimate = estimate;
    this.maxCalls = maxCalls;
  }
}

export type FlareReferenceErrorCode = 'unknown_reference' | 'cyclic_reference' | 'duplicate_name' | 'dependency_failed';

/** A `{$name}` or `let:` that cannot be resolved. Thrown before the command's requests. */
export class FlareReferenceError extends Error {
  code: FlareReferenceErrorCode;
  /** The name concerned. */
  reference: string;

  constructor(code: FlareReferenceErrorCode, reference: string, message: string) {
    super(message);
    this.name = 'FlareReferenceError';
    this.code = code;
    this.reference = reference;
  }
}

/**
 * `strict` turned an operation fallback into an error. It is a FlareApiError
 * (same `name`), with the code of the underlying failure or `vote_unreadable`.
 */
export class FlareStrictError extends FlareApiError {
  operation: PostProcessingCommand;
  report: OperationReport;

  constructor(report: OperationReport, init: FlareApiErrorInit) {
    super(init);
    this.operation = report.operation;
    this.report = report;
  }
}
