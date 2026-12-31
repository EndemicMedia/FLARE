/**
 * The most model calls a command can make, known before any of them.
 */
import type { FlareSpecInput } from '../types/index.js';
import { parseFlare } from '../parser/parseFlare.js';
import { toFlareSpec } from '../parser/spec.js';

export interface CallEstimate {
  /** One per listed model, those of `first:` included. */
  models: number;
  /** Calls made by post-processing steps and by `check:`. */
  operations: number;
  total: number;
}

/**
 * An upper bound: failed models and `filter` can only lower it. HTTP retries of
 * one call are not counted. Throws FlareParseError for an invalid command.
 */
export function estimateCalls(command: string | FlareSpecInput): CallEstimate {
  const spec = typeof command === 'string' ? parseFlare(command) : toFlareSpec(command);
  let answers = spec.model.length;
  let operations = 0;
  for (const { name } of spec.operations) {
    if (name === 'filter') continue;
    if (name === 'exp' || (name !== 'comb' && name !== 'majority' && answers > 1)) operations++;
    answers = 1;
  }
  const models = spec.model.length + (spec.first?.length ?? 0);
  if (spec.check !== undefined) operations++;
  return { models, operations, total: models + operations };
}
