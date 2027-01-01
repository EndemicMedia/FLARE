import { expect } from 'chai';
import { startApp } from '../helpers/startApp.js';

// Answers identify the model and whether the prompt was a post-processing step.
const reply = (body) => {
  const prompt = body.messages.at(-1).content;
  if (body.model === 'broken') {
    return { status: 404, data: { error: { code: 'model_not_found', message: 'no such model' } } };
  }
  if (prompt.startsWith('You are judging')) return '2';
  if (prompt.startsWith('Question')) return `${body.model} says ${prompt}`;
  return `processed(${prompt.split('\n')[0]})`;
};

describe('Multi-model workflows (in process, mock relay)', () => {
  let app;
  before(async () => { app = await startApp(reply); });
  after(() => app.close());
  beforeEach(() => { app.calls.length = 0; });

  const run = (command) => app.http.post('/process-flare', { command });
  const prompts = () => app.calls.map((call) => call.body.messages.at(-1).content);

  it('queries every listed model', async () => {
    const res = await run('{ flare model:a,b,c `Question` }');
    expect(res.status).to.equal(200);
    expect(app.calls.map((call) => call.body.model)).to.have.members(['a', 'b', 'c']);
  });

  it('combines several answers when no operation reduces them', async () => {
    const res = await run('{ flare model:a,b `Question` }');
    expect(res.data.result).to.include('a says Question').and.include('b says Question').and.include('---');
  });

  for (const operation of ['sum', 'vote', 'diff', 'exp', 'filter']) {
    it(`applies ${operation} to the model answers`, async () => {
      const res = await run(`{ flare model:a,b ${operation} \`Question\` }`);
      expect(res.status).to.equal(200);
      expect(res.data.result).to.be.a('string').that.is.not.empty;
    });
  }

  it('comb joins the answers without another model call', async () => {
    const res = await run('{ flare model:a,b comb `Question` }');
    expect(res.data.result).to.include('a says Question').and.include('b says Question');
    expect(app.calls).to.have.lengthOf(2);
  });

  it('runs chained operations in order', async () => {
    const res = await run('{ flare model:a,b vote sum exp `Question` }');
    expect(res.data.operations.map((o) => [o.operation, o.outcome])).to.deep.equal(
      [['vote', 'applied'], ['sum', 'skipped'], ['exp', 'applied']]
    );
    expect(res.data.result).to.match(/^processed\(Please expand/);
    const steps = prompts().slice(2);
    expect(steps).to.have.lengthOf(2);
    expect(steps[0]).to.include('a says Question').and.include('b says Question');
    // The expansion gets the answer the judge chose, and only that one.
    expect(steps[1]).to.include('b says Question').and.not.include('a says Question');
  });

  it('hands the text of one operation to the next', async () => {
    const res = await run('{ flare model:a,b diff exp `Question` }');
    expect(res.status).to.equal(200);
    expect(prompts().at(-1)).to.include('processed(');
  });

  it('returns the chosen answer verbatim', async () => {
    const res = await run('{ flare model:a,b vote `Question` }');
    expect(res.data.result).to.equal('b says Question');
  });

  it('continues when one model fails', async () => {
    const res = await run('{ flare model:broken,a `Question` }');
    expect(res.status).to.equal(200);
    expect(res.data.result).to.equal('a says Question');
  });

  it('answers 400 with the relay code for a model the relay does not have', async () => {
    const res = await run('{ flare model:broken sum `Question` }');
    expect(res.status).to.equal(400);
    expect(res.data).to.include({ success: false, code: 'model_not_found' });
  });
});
