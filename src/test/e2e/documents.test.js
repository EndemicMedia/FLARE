import { expect } from 'chai';
import { startApp } from '../helpers/startApp.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const usage = { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 };

/** A mock relay with latency that counts the calls in flight. */
function relay() {
  const state = { inFlight: 0, peak: 0 };
  state.reply = async (body) => {
    state.peak = Math.max(state.peak, ++state.inFlight);
    const prompt = body.messages.at(-1).content;
    // `slow:N` answers after N ms.
    await sleep(Number(/slow:(\d+)/.exec(prompt)?.[1] ?? 10));
    state.inFlight--;
    if (body.model === 'bad') {
      return { status: 403, data: { error: { code: 'origin_not_allowed', message: 'not allowed' } } };
    }
    return { status: 200, data: { model: body.model, usage, choices: [{ message: { content: `[${prompt}]` } }] } };
  };
  return state;
}

const document = (count, model = 'a') =>
  Array.from({ length: count }, (_, i) => `${i}: { flare model:${model} \`p${i}\` }`).join('\n');

describe('POST /process-text in parallel (mock relay)', () => {
  let state;
  let app;
  const start = async (config) => {
    state = relay();
    app = await startApp((body) => state.reply(body), undefined, config);
    return app;
  };
  afterEach(() => app.close());
  const send = (text, options) => app.http.post('/process-text', { text, options });

  it('keeps the order of the text when later commands answer first', async () => {
    await start();
    const text = 'A { flare model:a `slow:60 one` } B { flare model:a `slow:30 two` } C { flare model:a `three` } D';
    const res = await send(text);
    expect(res.data.processedText).to.equal('A [slow:60 one] B [slow:30 two] C [three] D');
    expect(res.data.commands.map((c) => c.result)).to.deep.equal(['[slow:60 one]', '[slow:30 two]', '[three]']);
    for (const { command, start: from, end } of res.data.commands) expect(text.slice(from, end)).to.equal(command);
    expect(state.peak).to.equal(3);
  });

  it('has at most 4 calls of one request in flight', async () => {
    await start();
    const res = await send(document(12));
    expect(res.status).to.equal(200);
    expect(state.peak).to.equal(4);
    expect(res.data.processedText.split('\n')).to.deep.equal(Array.from({ length: 12 }, (_, i) => `${i}: [p${i}]`));
  });

  it('counts the calls of all commands against that limit', async () => {
    await start();
    await send(document(5, 'a,b,c'));
    expect(state.peak).to.equal(4);
  });

  it('lets a request lower the concurrency but not raise it', async () => {
    await start();
    await send(document(4), { concurrency: 1 });
    expect(state.peak).to.equal(1);
    state.peak = 0;
    await send(document(12), { concurrency: 50 });
    expect(state.peak).to.equal(4);
  });

  it('caps the calls in flight of all requests together', async () => {
    await start({ maxRelayConcurrency: 6 });
    const results = await Promise.all([1, 2, 3].map(() => send(document(8))));
    expect(results.map((r) => r.status)).to.deep.equal([200, 200, 200]);
    expect(state.peak).to.equal(6);
    expect(app.calls).to.have.lengthOf(24);
  });

  it('keeps concurrent requests apart', async () => {
    await start();
    const results = await Promise.all(Array.from({ length: 10 }, (_, i) =>
      send(`{ flare model:a \`slow:${(i % 3) * 10 + 1} request ${i}\` }`)));
    results.forEach((res, i) => expect(res.data.processedText).to.equal(`[slow:${(i % 3) * 10 + 1} request ${i}]`));
  });

  it('reports status and usage of the whole text', async () => {
    await start();
    const ok = await send(document(3));
    expect(ok.data).to.include({ status: 'ok' });
    expect(ok.data.usage).to.deep.equal({ calls: 3, tokens: 6, promptTokens: 3, completionTokens: 3 });
    const partly = await send('{ flare model:a `x` } { flare model:bad `y` }');
    expect(partly.data.status).to.equal('degraded');
    expect(partly.data.commands[0]).to.include({ status: 'ok' });
    expect(partly.data.commands[1]).to.include({ success: false, status: 403 });
    expect(partly.data.processedText).to.match(/^\[x\] \[Error processing FLARE command: .*not allowed/);
  });

  it('refuses too many commands before any call', async () => {
    await start();
    const res = await send(document(21));
    expect(res.status).to.equal(400);
    expect(res.data).to.include({ success: false, code: 'too_many_commands', found: 21, maxCommands: 20 });
    expect(app.calls).to.be.empty;
  });

  it('refuses a text that could make too many calls, before any call', async () => {
    await start();
    const res = await send(document(20, 'a,a,a,a'));
    expect(res.status).to.equal(400);
    expect(res.data).to.include({ code: 'budget_exceeded', estimate: 80, maxCalls: 60 });
    const lowered = await send(document(3), { maxTotalCalls: 2 });
    expect(lowered.data).to.include({ code: 'budget_exceeded', estimate: 3, maxCalls: 2 });
    expect(app.calls).to.be.empty;
  });

  it('leaves a command over the per-command budget in the text', async () => {
    await start();
    const big = `{ flare model:${Array(21).fill('a').join(',')} \`big\` }`;
    const res = await send(`{ flare model:a \`x\` } ${big}`);
    expect(res.status).to.equal(200);
    expect(res.data.processedText).to.equal(`[x] ${big}`);
    expect(res.data.commands[1]).to.include({ success: false, code: 'budget_exceeded' });
    const alone = await send(big);
    expect(alone.status).to.equal(400);
    expect(alone.data).to.include({ success: false, code: 'budget_exceeded' });
    expect(app.calls).to.have.lengthOf(1);
  });

  it('ignores commands in fenced code and escaped ones', async () => {
    await start();
    const text = '```\n{ flare `no` }\n```\n\\{ flare `no` }\n';
    const res = await send(text);
    expect(res.data.processedText).to.equal(text);
    expect(app.calls).to.be.empty;
  });
});
