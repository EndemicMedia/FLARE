/**
 * Fetch-based HTTP client adapter (works in both browser and Node.js 18+).
 */
import type { HttpClient, HttpResponse, RequestOptions } from './types.js';

export class FetchHttpClient implements HttpClient {
  post(url: string, body: Record<string, unknown>, options?: RequestOptions): Promise<HttpResponse> {
    return this.request(
      url,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(options?.headers ?? {}) },
        body: JSON.stringify(body),
      },
      options
    );
  }

  get(url: string, options?: RequestOptions): Promise<HttpResponse> {
    return this.request(url, { method: 'GET', headers: { ...(options?.headers ?? {}) } }, options);
  }

  private async request(url: string, init: RequestInit, options?: RequestOptions): Promise<HttpResponse> {
    const controller = new AbortController();
    const userSignal = options?.signal;
    const onAbort = () => controller.abort(userSignal?.reason);
    if (userSignal?.aborted) onAbort();
    else userSignal?.addEventListener('abort', onAbort, { once: true });

    const timeoutId = setTimeout(() => {
      const error = new Error('Request timed out');
      error.name = 'TimeoutError';
      controller.abort(error);
    }, options?.timeout ?? 60000);

    let streaming = false;
    try {
      const response = await fetch(url, { ...init, signal: controller.signal });
      const headers: Record<string, string> = {};
      response.headers?.forEach((value, name) => {
        headers[name.toLowerCase()] = value;
      });

      const type = response.status >= 400 ? 'json' : (options?.responseType ?? 'json');
      let data: unknown;
      // A request to stream that is answered in JSON after all is parsed like any other.
      if (type === 'stream' && !(headers['content-type'] ?? '').includes('json')) {
        streaming = true; // keep the caller's signal attached while the body is read
        data = response.body;
      } else if (type === 'blob') {
        data = await response.blob();
      } else {
        data = await response.json().catch((error: unknown) => {
          if (controller.signal.aborted) throw error;
          return null;
        });
      }
      return { status: response.status, data, headers };
    } finally {
      clearTimeout(timeoutId);
      if (!streaming) userSignal?.removeEventListener('abort', onAbort);
    }
  }
}
