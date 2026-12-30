/** A relay that answers from memory. Nothing leaves the process. */
import { vi } from 'vitest';
import type { HttpResponse, RequestOptions } from '@flare/core';

export interface Call {
  method: 'GET' | 'POST';
  url: string;
  body?: Record<string, unknown>;
  headers: Record<string, string>;
}

export function mockHttp(answer: (call: Call) => HttpResponse | Promise<HttpResponse>) {
  const calls: Call[] = [];
  const send = async (call: Call) => {
    calls.push(call);
    return answer(call);
  };
  return {
    calls,
    client: {
      post: vi.fn((url: string, body: Record<string, unknown>, options?: RequestOptions) =>
        send({ method: 'POST', url, body, headers: options?.headers ?? {} })
      ),
      get: vi.fn((url: string, options?: RequestOptions) =>
        send({ method: 'GET', url, headers: options?.headers ?? {} })
      ),
    },
  };
}

export const chatAnswer = (content: string): HttpResponse => ({
  status: 200,
  data: { choices: [{ message: { content }, finish_reason: 'stop' }] },
});

export const failure = (status: number, code: string): HttpResponse => ({
  status,
  data: { error: { code, message: code } },
});
