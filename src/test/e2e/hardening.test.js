import { expect } from 'chai';
import sinon from 'sinon';
import { startApp } from '../helpers/startApp.js';

const notAllowed = () => ({ status: 403, data: { error: { code: 'origin_not_allowed', message: 'not allowed' } } });
const prompt = (body) => body.messages.at(-1).content;

describe('POST /process-flare report (mock relay)', () => {
  let app;
  before(async () => {
    app = await startApp((body) => (body.model === 'bad' ? notAllowed() : `answer from ${body.model}`));
  });
  after(() => app.close());

  it('says which models answered or failed and what each operation did', async () => {
    const res = await app.http.post('/process-flare', { command: '{ flare model:a,b,bad vote:bad `x` }' });
    expect(res.status).to.equal(200);
    expect(res.data.modelResponses.map((r) => [r.model, r.success])).to.deep.equal(
      [['a', true], ['b', true], ['bad', false]]
    );
    expect(res.data.modelResponses[2]).to.include({ errorCode: 'origin_not_allowed', status: 403 });
    expect(res.data.operations).to.have.lengthOf(1);
    expect(res.data.operations[0]).to.include({ operation: 'vote', outcome: 'fallback', model: 'bad' });
  });

  it('does not log the prompt', async () => {
    const log = sinon.spy(console, 'log');
    try {
      await app.http.post('/process-flare', { command: '{ flare model:a `top secret words` }' });
      expect(log.args.flat().join(' ')).to.not.include('top secret words');
    } finally {
      log.restore();
    }
  });

  it('answers errors and unknown routes as JSON with success:false', async () => {
    for (const [method, url, status] of [
      ['post', '/process-flare', 400],
      ['post', '/process-text', 400],
      ['get', '/nope', 404],
      ['get', '/process-flare', 404],
      ['delete', '/health', 404]
    ]) {
      const res = await app.http.request({ method, url, data: method === 'post' ? {} : undefined });
      expect(res.status, `${method} ${url}`).to.equal(status);
      expect(res.data, `${method} ${url}`).to.include({ success: false });
      expect(res.data.error).to.be.a('string').that.is.not.empty;
    }
  });
});

describe('POST /process-text report (mock relay)', () => {
  let app;
  before(async () => {
    app = await startApp((body) => {
      if (body.model === 'bad') return notAllowed();
      if (body.model === 'busy') {
        return { status: 429, data: { error: { code: 'rate_limited', message: 'slow' } }, headers: { 'retry-after': '7' } };
      }
      return `answer from ${body.model}`;
    });
  });
  after(() => app.close());
  const send = (text) => app.http.post('/process-text', { text });

  it('keeps the whitespace of the text', async () => {
    const text = '\n  Say: { flare model:a `Hi` }\n';
    const res = await send(text);
    expect(res.data.originalText).to.equal(text);
    expect(res.data.processedText).to.equal('\n  Say: answer from a\n');
  });

  it('reports every command when only some succeed', async () => {
    const res = await send('{ flare model:a `x` } { flare model:bad `y` } { flare temp:9 `z` }');
    expect(res.status).to.equal(200);
    expect(res.data.success).to.be.true;
    expect(res.data.commands.map((c) => c.success)).to.deep.equal([true, false, false]);
    expect(res.data.commands[0].modelResponses[0]).to.include({ model: 'a', success: true });
    expect(res.data.commands[1]).to.include({ code: 'origin_not_allowed', status: 403 });
    expect(res.data.commands[2]).to.include({ code: 'temperature_out_of_range' });
    expect(res.data.commands[2].error).to.include('Temperature');
  });

  it('answers 502 when every command failed at the relay', async () => {
    const res = await send('{ flare model:bad `y` }');
    expect(res.status).to.equal(502);
    expect(res.data).to.include({ success: false, code: 'origin_not_allowed' });
    expect(res.data.processedText).to.include('[Error processing FLARE command:');
    expect(res.data.commands).to.have.lengthOf(1);
  });

  it('passes on the rate limit when nothing succeeded', async () => {
    const res = await send('{ flare model:busy `y` }');
    expect(res.status).to.equal(429);
    expect(res.headers['retry-after']).to.equal('7');
  });

  it('answers 400 when every command is invalid', async () => {
    const text = '{ flare temp:9 `z` }';
    const res = await send(text);
    expect(res.status).to.equal(400);
    expect(res.data).to.include({ success: false, processedText: text });
  });

  it('still succeeds on a text without commands', async () => {
    const res = await send('plain text');
    expect(res.status).to.equal(200);
    expect(res.data).to.include({ success: true, processedText: 'plain text' });
  });
});

describe('client disconnect (mock relay)', () => {
  let app;
  let release;
  let arrived;
  before(async () => {
    app = await startApp(async (body) => {
      if (prompt(body) === 'hold') {
        arrived();
        await new Promise((resolve) => { release = resolve; });
      }
      return 'an answer';
    });
  });
  after(() => app.close());

  for (const [path, body] of [
    ['/process-flare', { command: '{ flare model:a,b vote `hold` }' }],
    ['/process-text', { text: '{ flare model:a `hold` } { flare model:a `next` }', options: { concurrency: 1 } }]
  ]) {
    it(`${path} aborts and makes no further relay calls`, async () => {
      const from = app.calls.length;
      const expected = path === '/process-flare' ? 2 : 1;
      let waiting = expected;
      const releases = [];
      const all = new Promise((resolve) => {
        arrived = () => { queueMicrotask(() => releases.push(release)); if (--waiting === 0) resolve(); };
      });
      const controller = new AbortController();
      const request = app.http.post(path, body, { signal: controller.signal }).catch(() => {});
      await all;
      controller.abort();
      await request;
      await new Promise((resolve) => setTimeout(resolve, 50));
      const signal = app.calls[from].signal;
      releases.forEach((done) => done());
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(signal?.aborted).to.equal(true);
      expect(app.calls.length - from).to.equal(expected);
    });
  }
});
