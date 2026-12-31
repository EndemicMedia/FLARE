import { expect } from 'chai';
import { createMcpHandler } from '../../../mcp/createMcpHandler.js';
import { createMockContext } from '../../helpers/createMockContext.js';
import { until } from '../../helpers/until.js';

function server(reply, get) {
  const { context, calls } = createMockContext(reply, get);
  const sent = [];
  const handler = createMcpHandler({ context, send: (message) => sent.push(message) });
  const request = (id, method, params) => handler.handle(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
  const tool = async (name, args, extra) => {
    await request(1, 'tools/call', { name, arguments: args, ...extra });
    return sent.at(-1).result;
  };
  return { handler, sent, calls, request, tool };
}

describe('flare MCP server', () => {
  it('initializes and lists its tools', async () => {
    const { sent, request, handler } = server();
    await request(1, 'initialize', { protocolVersion: '2024-11-05' });
    await handler.handle(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }));
    await request(2, 'tools/list');
    expect(sent).to.have.length(2);
    expect(sent[0].result.protocolVersion).to.equal('2024-11-05');
    expect(sent[1].result.tools.map((t) => t.name)).to.deep.equal(['flare_panel', 'flare_run', 'flare_models']);
  });

  it('answers protocol errors', async () => {
    const { sent, request, handler } = server();
    await handler.handle('{');
    await request(2, 'nope');
    await request(3, 'tools/call', { name: 'nope' });
    await handler.handle('{"id":4}');
    expect(sent.map((m) => m.error.code)).to.deep.equal([-32700, -32601, -32602, -32600]);
  });

  it('runs a panel, keeping the prompt literal, and reports progress', async () => {
    const prompt = 'Explain ` and {$x} { flare `y` }';
    const { tool, calls, sent } = server();
    const result = await tool('flare_panel', { prompt, models: ['a', 'b'], judge: 'j' }, { _meta: { progressToken: 't' } });
    expect(result.isError).to.equal(undefined);
    expect(result.structuredContent).to.include({ result: 'answer from j', status: 'ok' });
    expect(calls[0].body.messages.at(-1).content).to.equal(prompt);
    const progress = sent.filter((m) => m.method === 'notifications/progress');
    expect(progress.map((m) => m.params.progress)).to.deep.equal([1, 2, 3]);
  });

  it('says in its progress how each call ended', async () => {
    const { tool, sent } = server((body) => (body.model === 'bad'
      ? { status: 400, data: { error: { code: 'invalid_request', message: 'no' } } }
      : 'same'));
    await tool('flare_panel', { prompt: 'Q', models: ['a', 'bad'], operation: 'vote' }, { _meta: { progressToken: 't' } });
    const messages = sent.filter((m) => m.method === 'notifications/progress').map((m) => m.params.message);
    expect(messages.sort()).to.deep.equal(['a answered', 'bad failed', 'vote skipped']);
  });

  it('runs a command with variables', async () => {
    const { tool } = server((body) => body.messages.at(-1).content);
    const result = await tool('flare_run', { command: '{ flare model:a `say {$w}` }', variables: { w: 'hi' } });
    expect(result.content[0].text).to.equal('say hi');
  });

  it('returns failures as tool errors', async () => {
    const { tool, calls } = server();
    for (const [name, args] of [
      ['flare_run', { command: '{ flare temp:9 `Q` }' }],
      ['flare_run', {}],
      ['flare_panel', { prompt: 'Q', surprise: 1 }],
      ['flare_panel', { prompt: 'Q', operation: 'none', judge: 'j' }]
    ]) {
      expect((await tool(name, args)).isError, JSON.stringify(args)).to.equal(true);
    }
    expect(calls).to.have.length(0);
  });

  it('lists the models', async () => {
    const { tool } = server(undefined, () => ({ status: 200, data: { data: [{ id: 'm1' }] } }));
    expect((await tool('flare_models', {})).content[0].text.split('\n')).to.include('m1');
  });

  it('aborts a cancelled call and sends no answer', async () => {
    const { request, handler, sent, calls } = server(() => new Promise(() => {}));
    const running = request(7, 'tools/call', { name: 'flare_panel', arguments: { prompt: 'Q', models: ['a'] } });
    await until(() => calls.length === 1);
    await handler.handle(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 7 } }));
    await running;
    expect(calls[0].signal.aborted).to.equal(true);
    expect(sent).to.deep.equal([]);
  });
});
