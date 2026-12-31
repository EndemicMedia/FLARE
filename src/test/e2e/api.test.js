import { expect } from 'chai';
import { startApp } from '../helpers/startApp.js';

describe('FLARE API (in process, mock relay)', () => {
  let app;
  before(async () => { app = await startApp(); });
  after(() => app.close());

  it('answers health checks and reports the key', async () => {
    const res = await app.http.get('/health');
    expect(res.status).to.equal(200);
    expect(res.data).to.include({ status: 'healthy', version: '2.0.0', relayKeyConfigured: true });
  });

  it('describes the API', async () => {
    const res = await app.http.get('/api/info');
    expect(res.data.name).to.equal('FLARE API');
    expect(res.data.supportedCommands).to.have.members(['sum', 'vote', 'comb', 'diff', 'exp', 'filter', 'majority']);
    expect(res.data.supportedModels).to.include('auto');
  });

  it('sends a command to the relay with the key in the header only', async () => {
    const res = await app.http.post('/process-flare', { command: '{ flare model:auto `Hello` }' });
    expect(res.status).to.equal(200);
    expect(res.data).to.include({ success: true, result: 'answer from auto' });
    const call = app.calls.at(-1);
    expect(call.url).to.equal('https://relay.test/v1/chat/completions');
    expect(call.headers).to.deep.include({ Authorization: 'Bearer rk_test' });
  });

  it('replaces commands embedded in a text', async () => {
    const res = await app.http.post('/process-text', { text: 'Say: { flare model:auto `Hi` }.' });
    expect(res.data.processedText).to.equal('Say: answer from auto.');
  });

  it('answers 400 for a missing or invalid command', async () => {
    for (const body of [{}, { command: '' }, { command: 'nonsense' }]) {
      const res = await app.http.post('/process-flare', body);
      expect(res.status).to.equal(400);
      expect(res.data.error).to.be.a('string').that.is.not.empty;
    }
  });

  it('refuses a spec whose system or strict has the wrong type, and sends nothing', async () => {
    const before = app.calls.length;
    for (const extra of [{ system: null }, { system: { a: 1 } }, { strict: 'false' }]) {
      const res = await app.http.post('/process-flare', { spec: { prompt: 'x', ...extra } });
      expect(res.status).to.equal(400);
      expect(res.data.code).to.equal('unexpected_value');
    }
    expect(app.calls.length).to.equal(before);
  });

  it('points at a list of models written after an operation', async () => {
    const command = '{ flare model:a,b vote:x,y `q` }';
    for (const path of ['/process-flare', '/parse-flare']) {
      const res = await app.http.post(path, { command });
      expect(res.status).to.equal(400);
      expect(res.data.code).to.equal('invalid_model');
      expect(command.slice(res.data.start, res.data.end)).to.equal('vote:x,y');
    }
  });

  it('answers bad JSON and oversized bodies as JSON', async () => {
    const headers = { 'Content-Type': 'application/json' };
    const broken = await app.http.post('/process-flare', '{ nope', { headers });
    expect(broken.status).to.equal(400);
    expect(broken.data.success).to.be.false;

    const big = await app.http.post('/process-text', { text: 'x'.repeat(200 * 1024) });
    expect(big.status).to.equal(413);
    expect(big.data.success).to.be.false;
  });

  it('serves the comparison tool with the relay client it imports', async () => {
    const page = await app.http.get('/');
    expect(page.data).to.include('../shared/relay-client.js');
    const script = await app.http.get('/shared/relay-client.js');
    expect(script.status).to.equal(200);
    expect(script.headers['content-type']).to.include('javascript');
    expect(script.data).to.include('createBrowserRelayClient');
  });

  it('has no debug route', async () => {
    expect((await app.http.get('/test')).status).to.equal(404);
  });
});

describe('FLARE API relay failures', () => {
  let app;
  before(async () => {
    app = await startApp(() => ({
      status: 429,
      data: { error: { code: 'rate_limited', message: 'slow down' } },
      headers: { 'retry-after': '7' }
    }));
  });
  after(() => app.close());

  it('passes on the rate limit with its code and wait time', async () => {
    const res = await app.http.post('/process-flare', { command: '{ flare model:auto `x` }' });
    expect(res.status).to.equal(429);
    expect(res.data).to.include({ success: false, code: 'rate_limited' });
    expect(res.headers['retry-after']).to.equal('7');
  });
});
