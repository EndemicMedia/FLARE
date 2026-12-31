import { expect } from 'chai';
import { startApp } from '../helpers/startApp.js';
import { examples } from '../../../packages/core/dist/index.js';

const usage = { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 };
const reply = (body) => {
  if (body.model === 'bad') {
    return { status: 403, data: { error: { code: 'origin_not_allowed', message: 'not allowed' } } };
  }
  const judge = body.messages.at(-1).content.startsWith('You are judging');
  const content = judge ? '2' : `answer from ${body.model}`;
  return {
    status: 200,
    data: { model: body.model, usage, choices: [{ message: { content }, finish_reason: 'stop' }] }
  };
};

const TEXT_MODELS = { data: [{ id: 'm1', owned_by: 'x', context_window: 10 }, { id: 'auto', owned_by: 'relay' }] };
const MEDIA_MODELS = { data: [{ id: 'img', modality: 'image' }, { id: 'tts', modality: 'audio' }] };
const lists = (url) => ({ status: 200, data: url.includes('/media/') ? MEDIA_MODELS : TEXT_MODELS });

/** Parse a server-sent event body into [name, data] pairs. */
const events = (body) => body.trim().split('\n\n').map((block) => {
  const [event, data] = block.split('\n');
  return [event.slice('event: '.length), JSON.parse(data.slice('data: '.length))];
});

describe('FLARE 2.0 API (in process, mock relay)', () => {
  let app;
  beforeEach(async () => { app = await startApp(reply, lists); });
  afterEach(() => app.close());

  const post = (path, body) => app.http.post(path, body);
  const run = (body) => post('/process-flare', body);

  describe('POST /process-flare', () => {
    it('returns the structured result', async () => {
      const res = await run({ command: '{ flare model:a,b vote `Q` }' });
      expect(res.status).to.equal(200);
      expect(res.data).to.include({ success: true, result: 'answer from b', status: 'ok' });
      expect(res.data.operations[0].choice).to.deep.equal({ candidate: 1, modelIndex: 1, model: 'b', answeredBy: 'b' });
      expect(res.data.diagnostics).to.deep.equal([]);
      expect(res.data.trace.map((t) => [t.kind, t.model, t.ok])).to.deep.equal(
        [['model', 'a', true], ['model', 'b', true], ['operation', 'a', true]]
      );
      expect(res.data.usage).to.deep.equal({ calls: 3, tokens: 15, promptTokens: 9, completionTokens: 6 });
    });

    it('reports a degraded run', async () => {
      const res = await run({ command: '{ flare model:a,bad `Q` }' });
      expect(res.data.status).to.equal('degraded');
      expect(res.data.diagnostics[0]).to.include({ code: 'model_failed', modelIndex: 1 });
    });

    it('sends max and system to the relay', async () => {
      await run({ command: '{ flare model:a temp:0 max:50 system:`Be brief.` `Q` }' });
      expect(app.calls[0].body).to.include({ max_tokens: 50, temperature: 0 });
      expect(app.calls[0].body.messages[0]).to.deep.equal({ role: 'system', content: 'Be brief.' });
    });

    it('runs a spec and echoes it as a command', async () => {
      const spec = { prompt: 'Q', model: ['a', 'b'], temp: 0.2, maxTokens: 9, operations: [{ name: 'vote', model: 'j' }] };
      const res = await run({ spec });
      expect(res.status).to.equal(200);
      expect(res.data.command).to.equal('{ flare model:a,b temp:0.2 max:9 vote:j `Q` }');
      expect(app.calls.map((c) => c.body.model)).to.deep.equal(['a', 'b', 'j']);
    });

    it('rejects a bad spec, or a spec with a command', async () => {
      for (const [body, code] of [
        [{ spec: 'x' }, 'invalid_request'],
        [{ spec: [] }, 'invalid_request'],
        [{ spec: {} }, 'empty_prompt'],
        [{ spec: { prompt: 'x', model: 'a' } }, 'no_model'],
        [{ spec: { prompt: 'x', temp: 9 } }, 'temperature_out_of_range'],
        [{ spec: { prompt: 'x' }, command: '{ flare `x` }' }, 'invalid_request'],
        [{ command: 7 }, 'invalid_request']
      ]) {
        const res = await run(body);
        expect(res.status, JSON.stringify(body)).to.equal(400);
        expect(res.data).to.include({ success: false, code });
      }
      expect(app.calls).to.be.empty;
    });

    it('gives the position of a parse error in the string as sent', async () => {
      const res = await run({ command: '\n  { flare temp:x `Q` }' });
      expect(res.status).to.equal(400);
      expect(res.data).to.include({ code: 'invalid_temperature', line: 2, column: 11, start: 11 });
    });

    it('refuses a run over the call budget before any request', async () => {
      const models = Array(21).fill('a').join(',');
      const res = await run({ command: `{ flare model:${models} \`Q\` }` });
      expect(res.status).to.equal(400);
      expect(res.data).to.include({ code: 'budget_exceeded', estimate: 21, maxCalls: 20 });
      expect(app.calls).to.be.empty;
    });

    it('lets a request lower the budget but not raise it', async () => {
      const lower = await run({ command: '{ flare model:a,b `Q` }', options: { maxCalls: 1 } });
      expect(lower.data).to.include({ code: 'budget_exceeded', maxCalls: 1 });
      const models = Array(21).fill('a').join(',');
      const higher = await run({ command: `{ flare model:${models} \`Q\` }`, options: { maxCalls: 100 } });
      expect(higher.data).to.include({ code: 'budget_exceeded', maxCalls: 20 });
    });

    it('rejects unknown or invalid options', async () => {
      for (const options of [null, 5, [], { nope: 1 }, { maxCalls: 0 }, { concurrency: 1.5 }, { timeoutMs: '9' }]) {
        const res = await run({ command: '{ flare `Q` }', options });
        expect(res.status, JSON.stringify(options)).to.equal(400);
        expect(res.data.code).to.equal('invalid_options');
      }
      expect(app.calls).to.be.empty;
    });

    it('answers a strict fallback with the operation that failed', async () => {
      const res = await run({ command: '{ flare model:a,b vote:bad strict `Q` }' });
      expect(res.status).to.equal(502);
      expect(res.data).to.include({ success: false, code: 'origin_not_allowed', operation: 'vote' });
      expect(res.data.report).to.include({ outcome: 'fallback', model: 'bad' });
      expect(res.data.modelResponses.map((r) => r.success)).to.deep.equal([true, true]);
    });

    it('says what each model answered when all failed', async () => {
      const res = await run({ command: '{ flare model:bad,bad `Q` }' });
      expect(res.status).to.equal(502);
      expect(res.data.modelResponses).to.have.lengthOf(2);
      expect(res.data.modelResponses[0]).to.include({ success: false, status: 403 });
    });

    it('streams progress events and then the result', async () => {
      const res = await run({ command: '{ flare model:a,b vote `Q` }', stream: true });
      expect(res.status).to.equal(200);
      expect(res.headers['content-type']).to.include('text/event-stream');
      const list = events(res.data);
      const names = list.map(([name]) => name).filter((name) => name !== 'delta');
      expect(names[0]).to.equal('run-start');
      expect(list[0][1].estimate).to.deep.equal({ models: 2, operations: 1, total: 3 });
      expect(names.filter((n) => n === 'model-end')).to.have.lengthOf(2);
      expect(names.slice(-3)).to.deep.equal(['operation-start', 'operation-end', 'result']);
      expect(list.at(-1)[1]).to.include({ success: true, result: 'answer from b' });
    });

    it('ends a stream with an error event when the run fails', async () => {
      const res = await run({ command: '{ flare model:bad `Q` }', stream: true });
      const [name, data] = events(res.data).at(-1);
      expect(name).to.equal('error');
      expect(data).to.include({ success: false, code: 'origin_not_allowed' });
      expect(data.modelResponses).to.have.lengthOf(1);
    });

    it('answers JSON, not a stream, when the run cannot start', async () => {
      const res = await run({ command: '{ flare model:a,b `Q` }', stream: true, options: { maxCalls: 1 } });
      expect(res.status).to.equal(400);
      expect(res.headers['content-type']).to.include('application/json');
      expect(res.data.code).to.equal('budget_exceeded');
    });
  });

  describe('variables', () => {
    it('passes a result on to the command that names it', async () => {
      const res = await post('/process-text', { text: '{ flare model:b `Use {$a}` } | { flare let:a model:a `Q` }' });
      expect(res.status).to.equal(200);
      expect(res.data.processedText).to.equal('answer from b | answer from a');
      expect(res.data.commands[1]).to.include({ name: 'a', success: true });
      expect(app.calls).to.have.lengthOf(2);
    });

    it('reports a cycle and runs nothing of it', async () => {
      const res = await post('/process-text', { text: '{ flare let:a `{$a}` }' });
      expect(res.status).to.equal(400);
      expect(res.data.code).to.equal('cyclic_reference');
      expect(app.calls).to.be.empty;
    });

    it('refuses a single command with a reference, also when asked to stream', async () => {
      const res = await run({ command: '{ flare `{$a}` }', stream: true });
      expect(res.status).to.equal(400);
      expect(res.data.code).to.equal('unknown_reference');
    });
  });

  describe('POST /parse-flare', () => {
    it('returns the flat form, spec, canonical text, positions and estimate', async () => {
      const res = await post('/parse-flare', { command: '{flare model:a,b max:5 vote `Q`}' });
      expect(res.status).to.equal(200);
      expect(res.data.parsed).to.include({ command: 'Q', maxTokens: 5 });
      expect(res.data.spec).to.include({ maxTokens: 5, strict: false });
      expect(res.data.printed).to.equal('{ flare model:a,b max:5 vote `Q` }');
      expect(res.data.estimate).to.deep.equal({ models: 2, operations: 1, total: 3 });
      expect(res.data.ast.params.map((p) => p.key)).to.deep.equal(['model', 'max', 'vote']);
      expect(app.calls).to.be.empty;
    });

    it('prints a spec, escaping what needs it', async () => {
      const res = await post('/parse-flare', { spec: { prompt: 'use ` and {$x}' } });
      expect(res.status).to.equal(200);
      expect(res.data.printed).to.equal('{ flare `use \\` and \\{$x}` }');
      expect(res.data).to.not.have.property('ast');
    });

    it('gives code and position of an error', async () => {
      const res = await post('/parse-flare', { command: '{ flare nope:1 `Q` }' });
      expect(res.status).to.equal(400);
      expect(res.data).to.include({ success: false, code: 'unknown_parameter', start: 8, end: 14 });
    });
  });

  describe('POST /estimate', () => {
    it('costs a command without calling anything', async () => {
      const res = await post('/estimate', { command: '{ flare model:a,b,c vote `Q` }' });
      expect(res.data).to.deep.equal({
        success: true,
        estimate: { models: 3, operations: 1, total: 4 },
        maxCalls: 20,
        allowed: true
      });
      const over = await post('/estimate', { spec: { prompt: 'Q', model: ['a', 'b'] }, options: { maxCalls: 1 } });
      expect(over.data).to.include({ allowed: false, maxCalls: 1 });
      expect(app.calls).to.be.empty;
    });

    it('costs every command of a text', async () => {
      const text = 'a { flare model:a,b `x` } b { flare temp:9 `y` } c { flare `z` }';
      const res = await post('/estimate', { text });
      expect(res.data).to.include({ success: true, total: 3, allowed: true, maxCommands: 20, maxTotalCalls: 60 });
      expect(res.data.commands.map((c) => c.estimate?.total ?? c.code)).to.deep.equal(
        [2, 'temperature_out_of_range', 1]
      );
      expect(app.calls).to.be.empty;
    });

    it('answers 400 for nothing to cost', async () => {
      for (const body of [{}, { text: 5 }, { command: 'x' }]) {
        expect((await post('/estimate', body)).status, JSON.stringify(body)).to.equal(400);
      }
    });
  });

  describe('model lists', () => {
    it('lists text models, aliases first, with the server key', async () => {
      const res = await app.http.get('/models');
      expect(res.data.models).to.deep.equal([
        { id: 'auto', ownedBy: 'relay', isAlias: true },
        { id: 'm1', ownedBy: 'x', isAlias: false, contextWindow: 10 }
      ]);
      expect(app.calls[0].headers).to.deep.include({ Authorization: 'Bearer rk_test' });
      expect(JSON.stringify(res.data)).to.not.include('rk_test');
    });

    it('lists media models and filters by modality', async () => {
      expect((await app.http.get('/media-models')).data.models.map((m) => m.id)).to.deep.equal(['img', 'tts']);
      const images = await app.http.get('/media-models?modality=image');
      expect(images.data.models.map((m) => m.id)).to.deep.equal(['img']);
    });

    it('fetches each list once, also for requests arriving together', async () => {
      const paths = ['/models', '/models', '/models', '/media-models', '/media-models'];
      const results = await Promise.all(paths.map((path) => app.http.get(path)));
      await app.http.get('/models');
      expect(results.map((r) => r.status)).to.deep.equal([200, 200, 200, 200, 200]);
      expect(app.calls.map((c) => c.url.replace('https://relay.test', ''))).to.have.members(
        ['/v1/models?detail=full', '/v1/media/models']
      );
    });
  });

  describe('examples and info', () => {
    it('serves the examples of core, each of which runs', async () => {
      const res = await app.http.get('/examples');
      expect(res.data.examples).to.deep.equal([...examples]);
      expect(res.data.examples).to.not.be.empty;
      for (const { id, command } of res.data.examples) {
        const executed = await run({ command });
        expect(executed.status, id).to.equal(200);
        expect(executed.data.status, id).to.equal('ok');
      }
    });

    it('describes endpoints and limits, with examples that parse', async () => {
      const { data } = await app.http.get('/api/info');
      expect(data.limits).to.include({ commandsPerDocument: 20, callsPerCommand: 20, callsPerRequest: 60 });
      for (const { method, path } of data.endpoints) {
        const res = await app.http.request({ method, url: path, data: method === 'POST' ? {} : undefined });
        expect(res.status, `${method} ${path}`).to.not.equal(404);
      }
      for (const command of data.examples) {
        expect((await post('/parse-flare', { command })).status, command).to.equal(200);
      }
    });
  });

  describe('errors and headers', () => {
    const headers = { 'Content-Type': 'application/json', Origin: 'http://localhost:5173' };

    it('codes bad JSON and an oversized body, readable from the browser', async () => {
      const broken = await app.http.post('/process-flare', '{ nope', { headers });
      expect(broken.status).to.equal(400);
      expect(broken.data).to.include({ success: false, code: 'invalid_json' });
      const big = await app.http.post('/process-text', { text: 'x'.repeat(200 * 1024) }, { headers });
      expect(big.status).to.equal(413);
      expect(big.data).to.include({ success: false, code: 'payload_too_large' });
      for (const res of [broken, big]) {
        expect(res.headers['access-control-allow-origin']).to.equal('http://localhost:5173');
      }
    });

    it('handles bodies that are not JSON objects', async () => {
      for (const [data, type] of [['[1]', 'application/json'], ['hello', 'text/plain'], ['', 'application/json']]) {
        for (const path of ['/process-flare', '/process-text', '/parse-flare', '/estimate', '/generate-image']) {
          const res = await app.http.post(path, data, { headers: { 'Content-Type': type } });
          expect(res.status, `${path} ${type} ${data}`).to.equal(400);
          expect(res.data.success).to.be.false;
          expect(res.data.code).to.be.a('string');
        }
      }
      expect(app.calls).to.be.empty;
    });

    it('does not name the framework', async () => {
      expect((await app.http.get('/health')).headers).to.not.have.property('x-powered-by');
    });
  });
});

describe('model lists when the relay fails', () => {
  let app;
  let fail = true;
  before(async () => {
    app = await startApp(undefined, () => (fail
      ? { status: 429, data: { error: { code: 'rate_limited', message: 'slow' } }, headers: { 'retry-after': '3' } }
      : { status: 200, data: TEXT_MODELS }));
  });
  after(() => app.close());

  it('passes the failure on and does not cache it', async () => {
    const failed = await app.http.get('/models');
    expect(failed.status).to.equal(429);
    expect(failed.data).to.include({ success: false, code: 'rate_limited' });
    expect(failed.headers['retry-after']).to.equal('3');
    fail = false;
    expect((await app.http.get('/models')).status).to.equal(200);
  });
});

describe('FLARE 2.0 API run settings (in process, mock relay)', () => {
  let app;
  beforeEach(async () => { app = await startApp(reply, lists); });
  afterEach(() => app.close());
  const run = (body) => app.http.post('/process-flare', body);

  it('takes values of {$name} from variables', async () => {
    const command = '{ flare model:a `say {$word}` }';
    const res = await run({ command, variables: { word: 'hi' } });
    expect(res.status).to.equal(200);
    expect(app.calls[0].body.messages.at(-1).content).to.equal('say hi');
    const missing = await run({ command });
    expect(missing.data.code).to.equal('unknown_reference');
    expect((await run({ command, variables: { word: 1 } })).data.code).to.equal('invalid_request');
    expect(app.calls).to.have.length(1);
  });

  it('reuses answers only for requests that ask for the cache', async () => {
    const body = { command: '{ flare model:a `Q` }' };
    await run(body);
    await run({ ...body, options: { cache: true } });
    const again = await run({ ...body, options: { cache: true } });
    expect(app.calls).to.have.length(2);
    expect(again.data.diagnostics[0].code).to.equal('answers_cached');
    await app.http.post('/process-text', { text: body.command, options: { cache: true } });
    expect(app.calls).to.have.length(2);
  });

  it('accepts stragglers and refuses a bad value', async () => {
    const command = '{ flare model:a `Q` }';
    for (const stragglers of [false, { quorum: 1, graceMs: 0 }]) {
      expect((await run({ command, options: { stragglers } })).status).to.equal(200);
    }
    for (const options of [{ stragglers: true }, { stragglers: { quorum: 0 } }, { stragglers: { other: 1 } }, { cache: 1 }]) {
      expect((await run({ command, options })).data.code, JSON.stringify(options)).to.equal('invalid_options');
    }
  });

  it('can be told to wait for a slow model', async () => {
    const slow = await startApp(async (body) => {
      if (body.model === 'c') await new Promise((resolve) => setTimeout(resolve, 60));
      return `from ${body.model}`;
    }, lists);
    const command = '{ flare model:a,b,c sum:j `Q` }';
    const hurried = await slow.http.post('/process-flare', { command, options: { stragglers: { graceMs: 0 } } });
    const patient = await slow.http.post('/process-flare', { command, options: { stragglers: false } });
    await slow.close();
    expect(hurried.data.diagnostics.map((d) => d.code)).to.include('model_dropped');
    expect(patient.data.status).to.equal('ok');
  });
});
