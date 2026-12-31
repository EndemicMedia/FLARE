/**
 * A FlareContext whose HTTP client is a mock: no request leaves the process.
 * `reply(body, url)` returns the answer text for a chat request, or a full
 * { status, data } response.
 */
import { createContext } from '../../../packages/core/dist/index.js';

function abortable(value, signal) {
  if (!signal) return value;
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    if (signal.aborted) return abort();
    signal.addEventListener('abort', abort, { once: true });
    Promise.resolve(value).then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

export function createMockContext(reply = (body) => `answer from ${body.model}`, get) {
  const calls = [];
  const httpClient = {
    async post(url, body, options) {
      calls.push({ method: 'POST', url, body, headers: options?.headers, signal: options?.signal });
      // Like fetch, the mock gives up as soon as the signal aborts.
      const answer = await abortable(reply(body, url), options?.signal);
      if (typeof answer !== 'string') return answer;
      return {
        status: 200,
        data: { model: body.model, choices: [{ message: { content: answer }, finish_reason: 'stop' }] }
      };
    },
    async get(url, options) {
      calls.push({ method: 'GET', url, headers: options?.headers });
      if (!get) throw new Error(`Unexpected GET ${url}`);
      return get(url);
    }
  };
  const context = createContext({
    apiKey: 'rk_test',
    baseUrl: 'https://relay.test',
    retry: { attempts: 1 },
    httpClient
  });
  return { context, calls };
}
