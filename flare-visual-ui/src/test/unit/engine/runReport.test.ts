import { describe, it, expect, beforeEach } from 'vitest';
import { useFlareWorkflowStore } from '../../../store/flareWorkflowStore';
import { runWorkflow } from '../../../utils/runWorkflow';
import { demoWorkflow } from '../../../constants/demoWorkflow';
import { clearApiKey } from '../../../engine/apiKey';
import { mockHttp, chatAnswer, failure } from './mockHttp';

const state = () => useFlareWorkflowStore.getState();
const node = (id: string) => state().getNode(id)!.data as Record<string, unknown>;
const isVote = (body: unknown) => JSON.stringify(body).includes('Response 1');

describe('what a run reports', () => {
  beforeEach(() => {
    state().clear();
    clearApiKey();
    state().loadWorkflow(demoWorkflow());
  });

  it('shows a failed vote on its node and on the output', async () => {
    const { client } = mockHttp((call) => (isVote(call.body) ? failure(404, 'model_not_found') : chatAnswer('first')));
    await expect(runWorkflow({ httpClient: client })).resolves.toBeNull();
    expect(node('output-1').content).toBe('first');
    expect(node('output-1').warning).toMatch(/Vote failed \(model auto:fast\)/);
    expect(node('vote-1').status).toBe('error');
    expect(node('vote-1').error).toMatch(/unprocessed/);
  });

  it('names a failed model on the output', async () => {
    const { client } = mockHttp((call) =>
      call.body!.model === 'auto:large' ? failure(404, 'model_not_found') : chatAnswer('ok')
    );
    await runWorkflow({ httpClient: client });
    expect(node('output-1').warning).toMatch(/Model auto:large failed/);
  });

  it('gives each of two identical models its own answer', async () => {
    state().updateNode('model-2', { model: 'auto:fast', models: ['auto:fast'] });
    let count = 0;
    const { client, calls } = mockHttp((call) => chatAnswer(isVote(call.body) ? 'best' : `answer ${++count}`));
    await runWorkflow({ httpClient: client });
    expect(calls).toHaveLength(3);
    expect([node('model-1').result, node('model-2').result]).toEqual(['answer 1', 'answer 2']);
  });

  it('clears the result of an output that is no longer wired', async () => {
    state().updateNode('output-1', { content: 'old', warning: 'old' });
    state().removeEdge('vote-1--output-1');
    const { client } = mockHttp(() => chatAnswer('new'));
    await runWorkflow({ httpClient: client });
    expect(node('output-1').content).toBeNull();
    expect(node('output-1').warning).toBeUndefined();
    // With nowhere else to go, the result stays on the last node.
    expect(node('vote-1').result).toBe('new');
  });

  it('does not run the graph while the typed command is invalid', async () => {
    state().setSyntaxDraft('{ flare model:auto bogus `x` }');
    const { client, calls } = mockHttp(() => chatAnswer('ok'));
    await expect(runWorkflow({ httpClient: client })).resolves.toMatch(/^Not run/);
    expect(calls).toHaveLength(0);
  });

  it('runs a valid typed command that was not applied yet', async () => {
    state().setSyntaxDraft('{ flare model:auto `typed` }');
    const { client, calls } = mockHttp(() => chatAnswer('ok'));
    await expect(runWorkflow({ httpClient: client })).resolves.toBeNull();
    expect(calls.map((c) => c.body!.messages)).toEqual([[{ role: 'user', content: 'typed' }]]);
    expect(state().syntaxDraft).toBeNull();
  });
});
