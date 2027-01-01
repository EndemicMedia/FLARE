import { expect } from 'chai';
import { runCli } from '../../../cli/runCli.js';
import { createToolContext } from '../../../tool/createToolContext.js';
import { createMockContext } from '../../helpers/createMockContext.js';

async function cli(argv, { reply, files = {} } = {}) {
  const { context, calls } = createMockContext(reply);
  let out = '';
  let err = '';
  const code = await runCli({
    argv,
    env: {},
    stdout: { write: (s) => { out += s; } },
    stderr: { write: (s) => { err += s; } },
    readFile: async (path) => files[path],
    createRunContext: () => context
  });
  return { code, out, err, calls };
}

const failing = (body) => (body.model === 'bad'
  ? { status: 403, data: { error: { code: 'origin_not_allowed', message: 'no' } } }
  : `from ${body.model}`);

describe('flare command line', () => {
  it('prints the result of a command', async () => {
    const { code, out, err } = await cli(['{ flare model:a `Q` }']);
    expect([code, out, err]).to.deep.equal([0, 'answer from a\n', '']);
  });

  it('streams answers to standard error and keeps the result on standard output', async () => {
    const { code, out, err } = await cli(['--stream', '{ flare model:a,b sum:j `Q` }']);
    expect([code, out]).to.deep.equal([0, 'answer from j\n']);
    for (const block of ['--- model 1 (a)\nanswer from a\n', '--- model 2 (b)\nanswer from b\n',
      '--- operation 1 (j)\nanswer from j\n']) {
      expect(err).to.contain(block);
    }
  });

  it('shows the answer that replaced a cut-off one', async () => {
    let asks = 0;
    const reply = () => (asks++ === 0
      ? { status: 200, data: { model: 'a', choices: [{ message: { content: 'half' }, finish_reason: 'length' }] } }
      : 'the whole answer');
    const { out, err } = await cli(['--stream', '{ flare model:a `Q` }'], { reply });
    expect(out).to.equal('the whole answer\n');
    expect(err).to.contain('--- model 1 (a)\nhalf\n--- model 1: asked again, this replaces the answer above (a)\nthe whole answer\n');
  });

  it('keeps the answers of two judges apart and says which is not used', async () => {
    const reply = (body) => ({ a: 'from a', b: 'from b', j: 'no idea' }[body.model] ?? '2');
    const { out, err } = await cli(['--stream', '{ flare model:a,b vote:j `Q` }'], { reply });
    expect(out).to.equal('from b\n');
    expect(err).to.match(/--- operation 1 \(j\)\nno idea\n--- operation 1: failed, the text above is not used\n--- operation 1 \(\S+\)\n2\n/);
  });

  it('says that the text of a failed operation is not used', async () => {
    const reply = (body) => (body.model === 'j' ? 'no idea' : `from ${body.model}`);
    const { err } = await cli(['--stream', '{ flare model:a,b vote:j `Q` }'], { reply });
    expect(err).to.contain('--- operation 1 (j)\nno idea\n--- operation 1: failed, the text above is not used\n');
  });

  it('reads the command from standard input', async () => {
    const { out } = await cli([], { files: { '-': '{ flare model:a `Q` }\n' } });
    expect(out).to.equal('answer from a\n');
  });

  it('inserts variables as plain text', async () => {
    const { code, calls } = await cli(
      ['--var', 'a=x=y', '--var-file', 'b=f.txt', '{ flare model:m `{$a} and {$b}` }'],
      { files: { 'f.txt': '` } {$a} { flare `no` }' } }
    );
    expect(code).to.equal(0);
    expect(calls).to.have.length(1);
    expect(calls[0].body.messages.at(-1).content).to.equal('x=y and ` } {$a} { flare `no` }');
  });

  it('runs every command of a text', async () => {
    const { code, out } = await cli(['Start { flare model:a let:x `Q` } then { flare model:b `{$x}` } end']);
    expect(code).to.equal(0);
    expect(out).to.equal('Start answer from a then answer from b end\n');
  });

  it('warns on standard error and fails when nothing answers', async () => {
    const partial = await cli(['{ flare model:a,bad `Q` }'], { reply: failing });
    expect(partial.code).to.equal(0);
    expect(partial.err).to.match(/^warning: Model bad failed/);
    const none = await cli(['{ flare model:bad exact `Q` }'], { reply: failing });
    expect(none.code).to.equal(1);
    expect(none.out).to.equal('');
  });

  it('prints the report as JSON', async () => {
    const { out } = await cli(['--json', '{ flare model:a `Q` }']);
    expect(JSON.parse(out)).to.include({ result: 'answer from a', status: 'ok' });
  });

  it('estimates without asking or needing a key', async () => {
    const { code, out, calls } = await cli(['--estimate', '{ flare model:a,b,c sum `Q` }']);
    expect([code, out, calls.length]).to.deep.equal([0, '4\n', 0]);
  });

  it('refuses bad input before any request', async () => {
    for (const argv of [
      ['{ flare temp:9 `Q` }'],
      ['no command here'],
      ['--var', 'x', '{ flare `Q` }'],
      ['--timeout', 'soon', '{ flare `Q` }'],
      ['--nope'],
      ['{ flare `{$missing}` }']
    ]) {
      const { code, err, calls } = await cli(argv);
      expect([code, calls.length], argv.join(' ')).to.deep.equal([2, 0]);
      expect(err).to.match(/^flare: /);
    }
  });

  it('needs RELAY_API_KEY', () => {
    expect(() => createToolContext({})).to.throw('RELAY_API_KEY');
  });
});
