/**
 * Transport layer types — HTTP client abstraction for isomorphic code.
 */

export interface HttpResponse {
  status: number;
  /** Parsed JSON (or null), a Blob, or a ReadableStream, depending on responseType. */
  data: unknown;
  /** Response headers with lower-case names. */
  headers?: Record<string, string>;
}

export interface RequestOptions {
  headers?: Record<string, string>;
  /** Milliseconds. For 'stream' responses it only covers the wait for the headers. */
  timeout?: number;
  signal?: AbortSignal;
  /** Default 'json'. Error responses (status >= 400) are always parsed as JSON. */
  responseType?: 'json' | 'blob' | 'stream';
}

/**
 * Abstract HTTP client interface — implemented by platform-specific adapters.
 */
export interface HttpClient {
  post(url: string, body: Record<string, unknown>, options?: RequestOptions): Promise<HttpResponse>;
  get(url: string, options?: RequestOptions): Promise<HttpResponse>;
}
