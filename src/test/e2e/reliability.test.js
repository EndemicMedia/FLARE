import { expect } from 'chai';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { startApp } from '../helpers/startApp.js';
import { until } from '../helpers/until.js';
import { createShutdown } from '../../server/createShutdown.js';

const answer = (content = 'ok') => ({ status: 200, data: { choices: [{ message: { content } }] } });
const forever = () => new Promise(() => {});
const prompt = (body) => body.messages.at(-1).content;

describe('timeouts (mock relay)', () => {
  let app;
  before(async () => {
    app = await startApp((body) => (prompt(body) === 'hang' ? forever() : answer()), undefined,
      { requestTimeoutMs: 80 });
  });
  after(() => app.close());

  for (const [path, body] of [
    ['/process-flare', { command: '{ flare model:a,b,c,d,e,f `hang` }' }],
    ['/process-text', { text: '{ flare model:a `ok` } { flare model:a `hang` }' }]
  ]) {
    it(`${path} answers 504 and aborts its relay calls`, async () => {
      const from = app.calls.length;
      const res = await app.http.post(path, body);
      expect(res.status).to.equal(504);
      expect(res.data).to.include({ success: false, code: 'request_timeout' });
      const hung = app.calls.slice(from).filter((c) => prompt(c.body) === 'hang');
      expect(hung.length).to.be.greaterThan(0);
      expect(hung.every((c) => c.signal.aborted)).to.be.true;
    });
  }

  it('lets a request shorten the deadline, and reports it in a stream', async () => {
    const res = await app.http.post('/process-flare', {
      command: '{ flare model:a `hang` }', stream: true, options: { timeoutMs: 20 }
    });
    expect(res.data).to.include('event: error').and.include('request_timeout');
  });
});

describe('relay failure statuses (mock relay)', () => {
  let app;
  before(async () => {
    app = await startApp((body) => {
      const [status, code] = body.model.split('_');
      if (status === 'slow') throw Object.assign(new Error('Request timed out'), { name: 'TimeoutError' });
      if (status === 'down') throw new Error('ECONNREFUSED');
      return { status: Number(status), data: { error: { code, message: code } }, headers: { 'retry-after': '2' } };
    });
  });
  after(() => app.close());

  for (const [model, status, code] of [
    ['slow', 504, 'timeout'],
    ['down', 502, 'network_error'],
    ['401_invalidkey', 502, 'invalidkey'],
    ['500_boom', 502, 'boom'],
    ['503_nodriver', 503, 'nodriver'],
    ['504_late', 504, 'late']
  ]) {
    it(`answers ${status} for ${code}`, async () => {
      const res = await app.http.post('/process-flare', { command: `{ flare model:${model} \`x\` }` });
      expect(res.status).to.equal(status);
      expect(res.data).to.include({ success: false, code });
    });
  }
});

describe('an unexpected failure', () => {
  let app;
  before(async () => { app = await startApp(); });
  after(() => app.close());

  it('answers 500 without the details', async () => {
    app.app.locals.services.catalog.models = async () => { throw new Error('secret internals'); };
    const res = await app.http.get('/models');
    expect(res.status).to.equal(500);
    expect(res.data).to.deep.equal({ success: false, error: 'Internal server error.', code: 'internal_error' });
  });
});

describe('POST /generate-image abort (mock relay)', () => {
  const job = { status: 202, data: { id: 'mj_1', poll_url: '/v1/media/jobs/mj_1', status: 'queued' } };
  const running = () => ({ status: 200, data: { id: 'mj_1', status: 'running' } });
  let app;
  let start;
  let release;
  beforeEach(async () => {
    start = () => job;
    app = await startApp((body, url) => (url.endsWith('/cancel') ? { status: 200, data: {} } : start()), running);
  });
  afterEach(() => app.close());
  const polls = () => app.calls.filter((c) => c.method === 'GET' && c.url.includes('/jobs/'));
  const cancels = () => app.calls.filter((c) => c.url.endsWith('/mj_1/cancel'));

  async function disconnect(when) {
    const controller = new AbortController();
    const request = app.http
      .post('/generate-image', { prompt: 'x', model: 'auto' }, { signal: controller.signal })
      .catch(() => {});
    await until(when);
    controller.abort();
    await request;
  }

  it('cancels the job when the caller leaves while it runs', async () => {
    await disconnect(() => polls().length > 0);
    await until(() => cancels().length === 1);
  });

  it('cancels the job when the caller leaves while it is being started', async () => {
    start = () => new Promise((resolve) => { release = () => resolve(job); });
    await disconnect(() => release);
    release();
    await until(() => cancels().length === 1);
    expect(polls()).to.be.empty;
  });

  it('answers 504 and cancels the job after the deadline', async () => {
    const res = await app.http.post('/generate-image', { prompt: 'x', model: 'auto', options: { timeoutMs: 40 } });
    expect(res.status).to.equal(504);
    expect(res.data.code).to.equal('request_timeout');
    await until(() => cancels().length === 1);
  });

  it('keeps the images that worked when others fail', async () => {
    let started = 0;
    start = () => (++started === 1
      ? job
      : { status: 429, data: { error: { code: 'daily_cap_exceeded', message: 'cap' } } });
    app.app.locals.services.client.waitForJob = async () => ({ artifacts: [{ public_url: 'https://p/1' }] });
    const res = await app.http.post('/generate-image', { prompt: 'x', model: 'auto', count: 3 });
    expect(res.status).to.equal(200);
    expect(res.data.count).to.equal(1);
    expect(res.data.errors).to.deep.equal(['cap', 'cap']);
  });
});

describe('graceful shutdown (mock relay)', () => {
  let app;
  let release;
  beforeEach(async () => {
    release = undefined;
    app = await startApp(() => new Promise((resolve) => { release = () => resolve(answer('done')); }));
  });
  afterEach(() => app.close());
  const command = { command: '{ flare model:a `x` }' };

  it('lets a request in flight finish and takes no new one', async () => {
    const shutdown = createShutdown(app.app, app.server, { graceMs: 5000 });
    const request = app.http.post('/process-flare', command);
    await until(() => release);
    const closed = shutdown();
    expect(shutdown()).to.equal(closed);
    await app.http.get('/health').then(
      (res) => expect(res.data).to.include({ code: 'shutting_down' }),
      (error) => expect(error.code).to.match(/ECONNREFUSED|ECONNRESET/)
    );
    release();
    expect((await request).data).to.include({ success: true, result: 'done' });
    await closed;
  });

  it('aborts what is still running after the grace time', async () => {
    const shutdown = createShutdown(app.app, app.server, { graceMs: 30 });
    const request = app.http.post('/process-flare', command);
    await until(() => release);
    await shutdown();
    const res = await request;
    expect(res.status).to.equal(503);
    expect(res.data).to.include({ success: false, code: 'shutting_down' });
    expect(app.calls[0].signal.aborted).to.be.true;
  });

  it('turns new requests away while draining', async () => {
    app.app.locals.draining = true;
    const res = await app.http.post('/process-flare', command);
    expect(res.status).to.equal(503);
    expect(app.calls).to.be.empty;
  });
});

describe('the server process (local mock relay)', function () {
  this.timeout(20000);
  const file = fileURLToPath(new URL('../../server.js', import.meta.url));
  let relay;
  let child;
  let output;

  beforeEach(async () => {
    output = '';
    relay = http.createServer((req, res) => {
      req.resume();
      setTimeout(() => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(answer('from the local mock').data));
      }, 200);
    });
    await new Promise((resolve) => relay.listen(0, '127.0.0.1', resolve));
  });
  afterEach(async () => {
    if (child && child.exitCode === null) child.kill('SIGKILL');
    relay.closeAllConnections();
    await new Promise((resolve) => relay.close(resolve));
  });

  function start(env) {
    child = spawn(process.execPath, [file], {
      env: {
        PATH: process.env.PATH,
        RELAY_API_KEY: 'rk_test',
        RELAY_BASE_URL: `http://127.0.0.1:${relay.address().port}`,
        PORT: '0',
        ...env
      }
    });
    child.stdout.on('data', (data) => { output += data; });
    child.stderr.on('data', (data) => { output += data; });
    return new Promise((resolve) => child.on('exit', resolve));
  }

  it('finishes the request in flight on SIGTERM and exits 0', async () => {
    const exited = start();
    await until(() => /running at http:\S+/.test(output), 10000);
    const url = /running at (http:\S+)/.exec(output)[1];
    let arrived = false;
    relay.once('request', () => { arrived = true; });
    const request = fetch(`${url}/process-flare`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ command: '{ flare model:a `x` }' })
    }).then((res) => res.json());
    await until(() => arrived);
    child.kill('SIGTERM');
    expect(await request).to.include({ success: true, result: 'from the local mock' });
    expect(await exited).to.equal(0);
    expect(output).to.not.include('rk_test');
  });

  it('says so and exits when the port is taken', async () => {
    expect(await start({ PORT: String(relay.address().port) })).to.equal(1);
    expect(output).to.include('Cannot listen');
  });

  it('refuses to start with an invalid limit', async () => {
    expect(await start({ CONCURRENCY: 'many' })).to.equal(1);
    expect(output).to.include('CONCURRENCY must be a whole number');
  });
});
