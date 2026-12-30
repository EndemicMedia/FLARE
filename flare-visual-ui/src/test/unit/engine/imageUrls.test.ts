import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useFlareWorkflowStore } from '../../../store/flareWorkflowStore';
import { executeWorkflow } from '../../../utils/workflowExecutor';
import { clearApiKey } from '../../../engine/apiKey';
import { mockHttp } from './mockHttp';

const state = () => useFlareWorkflowStore.getState();

const relay = () =>
  mockHttp((call) => {
    if (call.url.endsWith('/v1/image')) return { status: 202, data: { id: 'mj_1', status: 'queued', poll_url: '/v1/media/jobs/mj_1' } };
    if (call.url.endsWith('/jobs/mj_1')) return { status: 200, data: { id: 'mj_1', status: 'succeeded', artifacts: [{ id: 'art_1' }] } };
    return { status: 200, data: new Blob(['png']) };
  }).client;

async function run() {
  const done = executeWorkflow(state().nodes, state().edges, { httpClient: relay() });
  await vi.runAllTimersAsync();
  await done;
}

describe('generated image URLs', () => {
  const revoke = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers();
    clearApiKey();
    state().clear();
    let n = 0;
    URL.createObjectURL = vi.fn(() => `blob:${++n}`);
    URL.revokeObjectURL = revoke.mockClear();
    state().setNodes([{ id: 'i', type: 'imageGeneration', position: { x: 0, y: 0 }, data: { prompt: 'cat' } } as never]);
    return () => vi.useRealTimers();
  });

  it('revokes an image that a new run replaced', async () => {
    await run();
    expect(revoke).not.toHaveBeenCalled();
    await run();
    expect(revoke.mock.calls).toEqual([['blob:1']]);
  });

  it('keeps an image that undo can bring back, until the workflow is cleared', async () => {
    await run();
    state().recordHistory();
    await run();
    expect(revoke).not.toHaveBeenCalled();
    state().clear();
    expect(revoke.mock.calls).toEqual([['blob:1'], ['blob:2']]);
  });
});
