import { describe, it, expect, beforeEach } from 'vitest';
import { useFlareWorkflowStore } from '../../../store/flareWorkflowStore';
import { useRunSettings, runSettingOptions, forgetAnswers } from '../../../store/runSettingsStore';
import { useLive, useAnswersSoFar as goOn } from '../../../store/liveStore';
import { runWorkflow } from '../../../utils/runWorkflow';
import { parseFlareToGraph } from '../../../utils/flareToGraph';
import { restoreResults, saveResults } from '../../../utils/lastResults';
import { exportWorkflow } from '../../../utils/workflowPersistence';
import { clearApiKey } from '../../../engine/apiKey';
import { mockHttp, chatAnswer } from './mockHttp';
import type { OutputNodeData } from '../../../types/nodes';

const state = () => useFlareWorkflowStore.getState();
const load = (command: string) => {
  const { nodes, edges } = parseFlareToGraph(command, 'f');
  state().loadWorkflow({ version: '1.0.0', nodes, edges });
};
const output = (id = 'f-0-output') => state().getNode(id)!.data as OutputNodeData;
const prompts = (body?: Record<string, unknown>) => (body!.messages as { content: string }[]).at(-1)!.content;

describe('runs with names, escalation, reuse and early answers', () => {
  beforeEach(() => {
    state().clear();
    clearApiKey();
    forgetAnswers();
    useRunSettings.getState().update({ waitForAll: false, quorum: 0, graceSeconds: 0, reuse: false });
    localStorage.clear();
  });

  it('runs a command after the one whose result it uses', async () => {
    load('{ flare model:a `use {$x}` }\n\n{ flare let:x model:b `one` }');
    const { client, calls } = mockHttp((call) => chatAnswer(call.body!.model === 'b' ? 'RESULT' : 'done'));
    await expect(runWorkflow({ httpClient: client })).resolves.toBeNull();
    expect(calls.map((c) => prompts(c.body))).toEqual(['one', 'use RESULT']);
    expect(output().content).toBe('done');
    expect(output().ranCommand).toContain('let:x');
  });

  it('does not run a command whose needed result failed', async () => {
    load('{ flare model:a `use {$x}` }\n\n{ flare let:x model:b `one` }');
    const { client, calls } = mockHttp(() => ({ status: 400, data: { error: { code: 'invalid_request', message: 'no' } } }));
    await expect(runWorkflow({ httpClient: client })).resolves.toContain('it uses {$x}');
    expect(calls).toHaveLength(1);
  });

  it('asks the connected models only when the quick ones disagree', async () => {
    load('{ flare first:q,r model:a `Q` }');
    const { client, calls } = mockHttp(() => chatAnswer('yes'));
    await runWorkflow({ httpClient: client });
    expect(calls).toHaveLength(2);
    expect(output().content).toBe('yes');
    expect(output().details).toMatchObject({ status: 'ok', first: [{ model: 'q' }, { model: 'r' }] });
    expect(output().details!.models[0]).toMatchObject({ notNeeded: true });
    expect(state().getNode('f-0-model-0')!.data.status).toBe('completed');
    expect(state().runSummary!.calls).toBe(2);
  });

  it('reuses answers when asked to, so that another run calls nothing', async () => {
    useRunSettings.getState().update({ reuse: true });
    load('{ flare model:a `Q` }');
    const { client, calls } = mockHttp(() => chatAnswer('hello'));
    await runWorkflow({ httpClient: client });
    await runWorkflow({ httpClient: client });
    expect(calls).toHaveLength(1);
    expect(output().details!.models[0]).toMatchObject({ cached: true });
  });

  it('turns the settings into engine options', () => {
    expect(runSettingOptions()).toEqual({});
    useRunSettings.getState().update({ quorum: 2, graceSeconds: 5 });
    expect(runSettingOptions()).toEqual({ stragglers: { quorum: 2, graceMs: 5000 } });
    useRunSettings.getState().update({ waitForAll: true });
    expect(runSettingOptions()).toEqual({ stragglers: false });
  });

  it('goes on with the answers so far, without asking any model again', async () => {
    useRunSettings.getState().update({ waitForAll: true });
    load('{ flare model:slow,b,c vote `Q` }');
    const { client, calls } = mockHttp((call) => {
      if (call.body!.model === 'slow') return new Promise(() => {});
      return chatAnswer(prompts(call.body).startsWith('You are judging') ? '2' : `by ${call.body!.model}`);
    });
    const done = runWorkflow({ httpClient: client });
    await expect.poll(() => useLive.getState().commands[0]?.finish).toBeTruthy();
    await expect.poll(() => useLive.getState().commands[0].entries.filter((e) => e.text).length).toBe(2);
    goOn();
    await expect(done).resolves.toBeNull();
    expect(calls).toHaveLength(4);
    expect(output().content).toBe('by c');
    expect(output().details).toMatchObject({ status: 'degraded', calls: 4 });
    expect(output().details!.models.map((m) => [m.ok, m.winner ?? false])).toEqual([
      [false, false],
      [true, false],
      [true, true],
    ]);
    expect(output().warning).toContain('was dropped');
    // Left out on request: nothing failed.
    expect(output().details!.models[0]).toMatchObject({ skipped: true });
    expect(state().getNode('f-0-model-0')!.data).toMatchObject({ status: 'completed' });
    expect(state().getNode('f-0-model-0')!.data.error).toBeUndefined();
    expect(useLive.getState().commands).toEqual({});
  });

  it('counts a majority of all the models when going on with the answers so far', async () => {
    load('{ flare model:a,b,c,d,e majority `Q` }');
    const { client } = mockHttp((call) =>
      ['a', 'b'].includes(call.body!.model as string) ? chatAnswer('yes') : new Promise(() => {})
    );
    const done = runWorkflow({ httpClient: client });
    await expect.poll(() => useLive.getState().commands[0]?.entries.filter((e) => e.text).length).toBe(2);
    goOn();
    await done;
    const [step] = output().details!.steps;
    expect(step).toMatchObject({ outcome: 'fallback', votes: { count: 2, of: 5 } });
    expect(step.error).toContain('2 of 5');
    expect(output().warning).toContain('Majority');
    expect(output().warning).not.toContain('undefined');
  });

  it('keeps the quick answers in the details when going on after an escalation', async () => {
    load('{ flare first:q,r model:slow,b,c filter vote `Q` }');
    const { client } = mockHttp((call) => {
      const model = call.body!.model as string;
      if (model === 'slow') return new Promise(() => {});
      return chatAnswer(prompts(call.body).startsWith('You are judging') ? '1' : `a long answer written by the model ${model}`);
    });
    const done = runWorkflow({ httpClient: client });
    await expect.poll(() => useLive.getState().commands[0]?.finish).toBeTruthy();
    await expect.poll(() => useLive.getState().commands[0].entries.filter((e) => e.key.includes(':model') && e.text).length).toBe(2);
    goOn();
    await done;
    expect(output().details!.first).toMatchObject([{ model: 'q' }, { model: 'r' }]);
    expect(output().details!.calls).toBe(state().runSummary!.calls);
    expect(state().runSummary!.calls).toBe(6);
  });

  it('refuses several commands that together exceed the document limit', async () => {
    load(Array.from({ length: 13 }, (_, i) => `{ flare model:a,b,c,d vote \`q${i}\` }`).join('\n\n'));
    const { client, calls } = mockHttp(() => chatAnswer('1'));
    await expect(runWorkflow({ httpClient: client })).resolves.toContain('65');
    expect(calls).toHaveLength(0);
  });

  it('keeps the last results for a reload, but not in files or links', async () => {
    load('{ flare model:a `Q` }');
    await runWorkflow({ httpClient: mockHttp(() => chatAnswer('kept')).client });
    const { nodes, edges } = state();
    saveResults(nodes, edges);
    const file = exportWorkflow(nodes, edges);
    expect(file).not.toContain('kept');
    const loaded = JSON.parse(file);
    const restored = restoreResults(loaded).nodes.find((n) => n.type === 'output')!.data as OutputNodeData;
    expect(restored.content).toBe('kept');
    loaded.nodes.find((n: { type: string }) => n.type === 'textInput').data.text = 'other';
    expect((restoreResults(loaded).nodes.find((n) => n.type === 'output')!.data as OutputNodeData).content).toBeNull();
  });
});
