import { describe, it, expect, beforeEach } from 'vitest';
import { useFlareWorkflowStore } from '../../../store/flareWorkflowStore';
import { runWorkflow } from '../../../utils/runWorkflow';
import { demoWorkflow } from '../../../constants/demoWorkflow';
import { clearApiKey } from '../../../engine/apiKey';
import { mockHttp, chatAnswer, failure } from './mockHttp';
import { stepSummary } from '../../../utils/runReport';
import type { ModelRun, RunDetails, StepRun } from '../../../types/run';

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
    let asked = 0;
    const { client } = mockHttp((call) => (isVote(call.body) ? failure(404, 'model_not_found') : chatAnswer(++asked === 1 ? 'first' : 'second')));
    await expect(runWorkflow({ httpClient: client })).resolves.toBeNull();
    expect(node('output-1').content).toBe('first');
    expect(node('output-1').warning).toMatch(/Vote failed \(model auto:fast\)/);
    expect(node('vote-1').status).toBe('error');
    // Said once, by the step's own line.
    expect(node('vote-1').error).toBeUndefined();
    const [step] = node('vote-1').report as StepRun[];
    expect(stepSummary(step)).toMatch(/^Failed: Model not found.*\. The first answer is shown\.$/);
    // Nobody won a vote that did not happen.
    expect(step.chosen).toBeUndefined();
    for (const id of ['model-1', 'model-2']) {
      expect((node(id).report as ModelRun[]).some((r) => r.winner)).toBe(false);
    }
    expect((node('output-1').details as RunDetails).models.some((m) => m.winner)).toBe(false);
  });

  it('gives each failed model one short line, and says Not run after them', async () => {
    const { client } = mockHttp(() => failure(403, 'project_paused'));
    const message = await runWorkflow({ httpClient: client });
    expect(message).toBe('All models failed: This relay project is paused. Check it on the relay, or use another key.');
    expect(node('model-1').error).toBe('auto:fast: This relay project is paused. Check it on the relay, or use another key.');
    expect(node('vote-1').error).toBe('Not run: no model answered.');
    expect(node('output-1').error).toBe('Not run: no model answered.');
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
    expect(calls).toHaveLength(5) // two more judges are asked;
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
