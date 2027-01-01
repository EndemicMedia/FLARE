/**
 * Turn an engine error into a message for the user. Branches on the error code.
 */
import { FlareApiError, FlareStrictError } from '@flare/core';

export function describeError(error: unknown): string {
  // Says which step failed, which the code of the underlying failure does not.
  if (error instanceof FlareStrictError) return error.message;
  if (!(error instanceof FlareApiError)) {
    return error instanceof Error ? error.message : String(error);
  }
  switch (error.code) {
    case 'missing_api_key':
      return 'The relay does not allow this without a key on this site. Open Settings and add your relay key.';
    case 'QUOTA_EXHAUSTED':
      return "Today's allowance for this image model is used up (resets 00:00 UTC). Choose another image model if the list has one, or run again after the reset.";
    case 'origin_not_allowed':
      return 'The relay refused this request: this site is not registered for keyless use. Open Settings and add your relay key.';
    case 'invalid_api_key':
      return 'Your saved relay key was rejected. Open Settings to replace or clear it.';
    case 'unauthorized':
      return 'The relay rejected the request as not signed in. Open Settings and check your relay key.';
    case 'project_paused':
      return 'This relay project is paused. Check it on the relay, or use another key.';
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

/** The engine's wrapping around the relay's own message. */
const plain = (message: string) =>
  message.replace(/^Failed to query model \S+?(?: after \d+ attempts)?: /, '').replace(/ \([A-Za-z0-9_]+\)$/, '');

/** One short line for the failure of one call, from what a result or report keeps of it. */
export function describeFailure(failure: {
  error?: string;
  errorCode?: string;
  status?: number;
  retryAfterMs?: number;
  model?: string;
}): string {
  const { error = 'The request failed', errorCode, status, retryAfterMs, model } = failure;
  if (!errorCode) return plain(error);
  return describeError(new FlareApiError({ code: errorCode, status, retryAfterMs, model, message: plain(error) }));
}
