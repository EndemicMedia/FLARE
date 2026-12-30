/**
 * Turn an engine error into a message for the user. Branches on the error code.
 */
import { FlareApiError } from '@flare/core';

export function describeError(error: unknown): string {
  if (!(error instanceof FlareApiError)) {
    return error instanceof Error ? error.message : String(error);
  }
  switch (error.code) {
    case 'missing_api_key':
      return 'The relay does not allow this without a key on this site. Open Settings and add your relay key.';
    case 'QUOTA_EXHAUSTED':
      return "Today's Workers AI allowance is used up (resets 00:00 UTC). Choose the 'auto' image model, which is slower.";
    case 'origin_not_allowed':
      return 'The relay refused this request: this site is not registered for keyless use. Open Settings and add your relay key.';
    case 'invalid_api_key':
      return 'Your saved relay key was rejected. Open Settings to replace or clear it.';
    case 'model_not_found':
      return `Model not found${error.model ? `: ${error.model}` : ''}. Pick another model.`;
    case 'daily_cap_exceeded':
    case 'image_cap_exceeded':
      return `The daily limit is reached${error.resetsAt ? ` (resets ${error.resetsAt})` : ''}.`;
  }
  if (error.status === 429) {
    const wait = error.retryAfterMs ? ` Try again in ${Math.ceil(error.retryAfterMs / 1000)} s.` : ' Try again shortly.';
    return `Rate limit reached.${wait}`;
  }
  return error.message;
}
