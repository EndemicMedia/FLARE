/**
 * A FlareContext whose HTTP client is a mock: no request leaves the process.
 * `reply(body, url)` returns the answer text for a chat request, or a full
 * { status, data } response.
 */
import { createContext } from '../../../packages/core/dist/index.js';

export function createMockContext(reply = (body) => `answer from ${body.model}`, get) {
  const calls = [];
  const httpClient = {
    async post(url, body, options) {
      calls.push({ method: 'POST', url, body, headers: options?.headers, signal: options?.signal });
      const answer = await reply(body, url);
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
