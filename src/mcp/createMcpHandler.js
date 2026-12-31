// START: createMcpHandler function
/**
 * The Model Context Protocol over JSON-RPC messages: `handle(line)` takes one
 * message and `send` receives what goes back. `close()` aborts running calls.
 */
import { createLimiter } from '../../packages/core/dist/index.js';
import { callMcpTool } from './callMcpTool.js';
import { mcpTools } from './mcpTools.js';

const VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
/** Model calls in flight for all tool calls together. */
const CONCURRENCY = 8;

function describeProgress(event) {
  if (event.type === 'operation-end') {
    const ended = { applied: 'done', fallback: 'failed', skipped: 'skipped' }[event.report.outcome];
    return `${event.operation} ${ended}`;
  }
  const { success, errorCode } = event.response;
  if (success) return `${event.model} answered`;
  if (errorCode === 'dropped') return `${event.model} was not waited for`;
  return `${event.model} ${errorCode === 'not_needed' ? 'was not needed' : 'failed'}`;
}

export function createMcpHandler({ context, send }) {
  const running = new Map();
  const limiter = createLimiter(CONCURRENCY);
  const answer = (id, result) => send({ jsonrpc: '2.0', id, result });
  const refuse = (id, code, message) => send({ jsonrpc: '2.0', id, error: { code, message } });

  async function call(id, params = {}) {
    if (!mcpTools.some((tool) => tool.name === params.name)) {
      return refuse(id, -32602, `Unknown tool: ${params.name}`);
    }
    const controller = new AbortController();
    running.set(id, controller);
    const progressToken = params._meta?.progressToken;
    let progress = 0;
    // Keeps a client with a short tool timeout informed.
    const onEvent = progressToken === undefined ? undefined : (event) => {
      if (event.type !== 'model-end' && event.type !== 'operation-end') return;
      const message = describeProgress(event);
      send({
        jsonrpc: '2.0',
        method: 'notifications/progress',
        params: { progressToken, progress: ++progress, message }
      });
    };
    const result = await callMcpTool(
      params.name,
      params.arguments,
      { ...context, limiter, signal: controller.signal },
      { onEvent }
    );
    running.delete(id);
    // A cancelled request gets no answer.
    if (!controller.signal.aborted) answer(id, result);
  }

  return {
    async handle(line) {
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        return refuse(null, -32700, 'Parse error');
      }
      const { id, method, params } = message ?? {};
      if (typeof method !== 'string') {
        // A response to us needs nothing; anything else is not a request.
        if (message?.result === undefined && message?.error === undefined) refuse(id ?? null, -32600, 'Invalid request');
        return;
      }
      if (id === undefined) {
        if (method === 'notifications/cancelled') running.get(params?.requestId)?.abort(new Error('Cancelled'));
        return;
      }
      if (method === 'initialize') {
        const asked = params?.protocolVersion;
        return answer(id, {
          protocolVersion: VERSIONS.includes(asked) ? asked : VERSIONS[0],
          capabilities: { tools: {} },
          serverInfo: { name: 'flare', version: '2.0.0' }
        });
      }
      if (method === 'ping') return answer(id, {});
      if (method === 'tools/list') return answer(id, { tools: mcpTools });
      if (method === 'tools/call') return call(id, params);
      return refuse(id, -32601, `Method not found: ${method}`);
    },
    close() {
      for (const controller of running.values()) controller.abort(new Error('The server is closing'));
    }
  };
}
// END: createMcpHandler function
