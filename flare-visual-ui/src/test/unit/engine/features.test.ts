/** A run of the 2.0 features: settings, limits, live progress and the report. */
import { describe, it, expect, beforeEach } from 'vitest';
import { useFlareWorkflowStore } from '../../../store/flareWorkflowStore';
import { useRunLimits } from '../../../store/runLimitsStore';
import { runWorkflow } from '../../../utils/runWorkflow';
import { parseFlareToGraph } from '../../../utils/flareToGraph';
import { estimateRun } from '../../../utils/estimate';
import { clearApiKey } from '../../../engine/apiKey';
import type { RunDetails } from '../../../types/run';
import { mockHttp, chatAnswer, failure, type Call } from './mockHttp';

const state = () => useFlareWorkflowStore.getState();
const node = (id: string) => state().getNode(id)!.data as unknown as Record<string, unknown>;
const load = (text: string) => {
  const { nodes, edges } = parseFlareToGraph(text, 'f');
  state().loadWorkflow({ version: '1.0.0', nodes, edges });
};
const content = (call: Call) => (call.body!.messages as { role: string; content: string }[]).at(-1)!.content;
const isJudge = (call: Call) => content(call).startsWith('You are judging');
const served = (text: string, tokens = 10) => ({
  status: 200,
  data: {
    model: 'served-model',
    choices: [{ message: { content: text }, finish_reason: 'stop' }],
    usage: { prompt_tokens: tokens - 4, completion_tokens: 4, total_tokens: tokens },
  },
});

describe('a run with 2.0 settings', () => {
  beforeEach(() => {
    state().clear();
    clearApiKey();
    localStorage.clear();
    useRunLimits.getState().reset();
  });

  it('sends temperature, max tokens and system prompt, and the step model', async () => {
    load('{ flare model:a,b temp:0.2 max:600 system:`Be brief.` sum:c `Q` }');
    const { client, calls } = mockHttp(() => chatAnswer('ok'));
    await expect(runWorkflow({ httpClient: client })).resolves.toBeNull();
    expect(calls[0].body).toEqual({
      model: 'a',
      temperature: 0.2,
      max_tokens: 600,
      messages: [
        { role: 'system', content: 'Be brief.' },
        { role: 'user', content: 'Q' },
      ],
      stream: true,
      stream_options: { include_usage: true },
    });
    expect(calls[2].body).toMatchObject({ model: 'c', max_tokens: 600 });
  });

  it('reports models, the vote winner, usage and timing', async () => {
    load('{ flare model:a,b vote:judge `Q` }');
    const { client } = mockHttp((call) => (isJudge(call) ? served('2', 7) : served(`from ${call.body!.model}`)));
    await runWorkflow({ httpClient: client });

    expect(node('f-0-output').content).toBe('from b');
    const details = node('f-0-output').details as RunDetails;
    expect(details).toMatchObject({ status: 'ok', calls: 3, tokens: 27, promptTokens: 15, completionTokens: 12 });
    expect(details.models.map((m) => [m.model, m.answeredBy, m.winner ?? false, m.tokens])).toEqual([
      ['a', 'served-model', false, 10],
      ['b', 'served-model', true, 10],
    ]);
    expect(details.steps[0]).toMatchObject({ operation: 'vote', outcome: 'applied', model: 'judge', chosen: 2, chosenModel: 'served-model' });
    expect(details.models.every((m) => typeof m.durationMs === 'number')).toBe(true);
    expect(node('f-0-post-0').report).toMatchObject([{ chosen: 2 }]);
    expect(node('f-0-model-1').report).toMatchObject([{ winner: true, answeredBy: 'served-model' }]);
    expect(state().runSummary).toMatchObject({ status: 'ok', calls: 3, tokens: 27 });
    expect(state().runProgress).toEqual({ done: 3, total: 3 });
  });

  it('marks a run with a failed model degraded', async () => {
    load('{ flare model:a,b `Q` }');
    const { client } = mockHttp((call) => (call.body!.model === 'b' ? failure(404, 'model_not_found') : chatAnswer('ok')));
    await runWorkflow({ httpClient: client });
    const details = node('f-0-output').details as RunDetails;
    expect(details.status).toBe('degraded');
    expect(details.notes.map((n) => n.message).join()).toMatch(/Model b failed/);
    expect(state().runSummary?.status).toBe('degraded');
  });

  it('fails under strict instead of falling back, and keeps the answers', async () => {
    load('{ flare model:a,b vote strict `Q` }');
    const { client } = mockHttp((call) => chatAnswer(isJudge(call) ? 'no idea' : `from ${call.body!.model}`));
    await expect(runWorkflow({ httpClient: client })).resolves.toMatch(/Strict mode: vote failed/);
    expect(node('f-0-output').content).toBeNull();
    expect(node('f-0-output').status).toBe('error');
    expect(node('f-0-post-0').status).toBe('error');
    expect(node('f-0-model-0')).toMatchObject({ status: 'completed', result: 'from a' });
    expect(state().executionState).toBe('error');
  });

  it('shows each model and step as it happens', async () => {
    load('{ flare model:a,b vote `Q` }');
    const release: (() => void)[] = [];
    const { client } = mockHttp(
      (call) => new Promise((resolve) => release.push(() => resolve(chatAnswer(isJudge(call) ? '1' : `ok ${call.body!.model}`))))
    );
    const done = runWorkflow({ httpClient: client });
    await expect.poll(() => release.length).toBe(2);
    expect(node('f-0-model-0').status).toBe('loading');
    expect(node('f-0-post-0').status).toBe('queued');

    release[0]();
    await expect.poll(() => node('f-0-model-0').status).toBe('completed');
    expect(node('f-0-model-0').result).toBe('ok a');
    expect(node('f-0-model-1').status).toBe('loading');
    expect(state().runProgress).toEqual({ done: 1, total: 3 });

    release[1]();
    await expect.poll(() => release.length).toBe(3);
    expect(node('f-0-post-0').status).toBe('loading');
    release[2]();
    await expect(done).resolves.toBeNull();
    expect(node('f-0-post-0').status).toBe('completed');
  });

  it('keeps to the parallel limit across commands', async () => {
    useRunLimits.getState().setLimit('concurrency', 1);
    load('{ flare model:a,b `one` }\n{ flare model:c,d `two` }');
    let active = 0;
    let most = 0;
    const { client, calls } = mockHttp(async () => {
      most = Math.max(most, ++active);
      await new Promise((resolve) => setTimeout(resolve, 1));
      active--;
      return chatAnswer('ok');
    });
    await runWorkflow({ httpClient: client });
    expect(calls).toHaveLength(4);
    expect(most).toBe(1);
  });

  it('sends nothing when one command is over the call limit', async () => {
    useRunLimits.getState().setLimit('maxCalls', 2);
    load('{ flare model:a `fine` }\n{ flare model:a,b vote `too big` }');
    const { client, calls } = mockHttp(() => chatAnswer('ok'));
    await expect(runWorkflow({ httpClient: client })).resolves.toMatch(/can make 3 model calls, more than the limit of 2/);
    expect(calls).toHaveLength(0);
  });

  it('runs repeated models and steps as often as written', async () => {
    load('{ flare model:a,a exp exp `Q` }');
    const { client, calls } = mockHttp(() => chatAnswer('ok'));
    await runWorkflow({ httpClient: client });
    expect(calls).toHaveLength(4);
    expect((node('f-0-output').details as RunDetails).steps).toHaveLength(2);
  });

  it('does not save or share the report', async () => {
    load('{ flare model:a `Q` }');
    const { client } = mockHttp(() => chatAnswer('secret'));
    await runWorkflow({ httpClient: client });
    const { exportWorkflow } = await import('../../../utils/workflowPersistence');
    expect(exportWorkflow(state().nodes, state().edges)).not.toContain('secret');
  });
});

describe('estimate beside Run', () => {
  const of = (text: string) => {
    const { nodes, edges } = parseFlareToGraph(text);
    return estimateRun(nodes, edges);
  };

  it('counts the most calls, all together and per command', () => {
    expect(of('{ flare model:a,b,c vote exp `Q` }\n{ flare model:a `R` }')).toMatchObject({
      calls: 6,
      largest: 5,
      commands: 2,
      images: 0,
    });
  });

  it('follows the typed command, and gives up on a broken one', () => {
    expect(estimateRun([], [], '{ flare model:a,b,c sum `x` }')?.calls).toBe(4);
    expect(estimateRun([], [], '{ flare bogus `x` }')).toBeNull();
    expect(estimateRun([], [], 'nonsense')).toBeNull();
    expect(estimateRun([], [])).toBeNull();
  });
});

describe('run limits', () => {
  it('stay in range and are remembered', () => {
    useRunLimits.getState().setLimit('maxCalls', 1000);
    useRunLimits.getState().setLimit('concurrency', 0);
    expect(useRunLimits.getState()).toMatchObject({ maxCalls: 100, concurrency: 1 });
    expect(JSON.parse(localStorage.getItem('flare_run_limits')!)).toEqual({ maxCalls: 100, concurrency: 1 });
    useRunLimits.getState().reset();
    expect(useRunLimits.getState()).toMatchObject({ maxCalls: 20, concurrency: 4 });
  });
});
