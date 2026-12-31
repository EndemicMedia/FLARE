/**
 * The two tool entry points as real processes, against a local mock relay.
 */
import { expect } from 'chai';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';

const entry = (name) => fileURLToPath(new URL(`../../${name}`, import.meta.url));

describe('flare tools (child processes, local mock relay)', () => {
  let relay;
  let env;
  beforeEach(async () => {
    relay = createServer((req, res) => {
      req.resume();
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ choices: [{ message: { content: 'pong' }, finish_reason: 'stop' }] }));
    });
    await new Promise((resolve) => relay.listen(0, '127.0.0.1', resolve));
    env = { PATH: process.env.PATH, RELAY_API_KEY: 'rk_test', RELAY_BASE_URL: `http://127.0.0.1:${relay.address().port}` };
  });
  afterEach(() => {
    relay.closeAllConnections();
    relay.close();
  });

  const start = (name, args = [], childEnv = env) => {
    const child = spawn(process.execPath, [entry(name), ...args], { env: childEnv });
    const output = { out: '', err: '' };
    child.stdout.on('data', (chunk) => { output.out += chunk; });
    child.stderr.on('data', (chunk) => { output.err += chunk; });
    const done = new Promise((resolve) => child.on('close', (code) => resolve({ code, ...output })));
    return { child, done, output };
  };

  it('runs the command line with standard input', async () => {
    const { child, done } = start('flare.js');
    child.stdin.end('{ flare model:a `ping` }');
    expect(await done).to.deep.equal({ code: 0, out: 'pong\n', err: '' });
  });

  it('serves MCP over stdio and exits when the input closes', async () => {
    const { child, done, output } = start('flareMcp.js');
    const call = { name: 'flare_panel', arguments: { prompt: 'ping', models: ['a'] } };
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: call })}\n`);
    while (!output.out.includes('\n')) await new Promise((resolve) => child.stdout.once('data', resolve));
    child.stdin.end();
    const { code, out } = await done;
    expect(code).to.equal(0);
    expect(JSON.parse(out).result.content[0].text).to.equal('pong');
  });

  it('does not start without a key', async () => {
    const { done } = start('flareMcp.js', [], { PATH: env.PATH });
    const { code, out, err } = await done;
    expect([code, out]).to.deep.equal([1, '']);
    expect(err).to.contain('RELAY_API_KEY');
  });
});
