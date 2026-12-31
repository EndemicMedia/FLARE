import { describe, it, expect, beforeEach } from 'vitest';
import { useFlareWorkflowStore } from '../../../store/flareWorkflowStore';
import { runWorkflow } from '../../../utils/runWorkflow';
import { cancelRun } from '../../../utils/runController';
import { demoWorkflow } from '../../../constants/demoWorkflow';
import { clearApiKey, setApiKey } from '../../../engine/apiKey';
import { mockHttp, chatAnswer, failure } from './mockHttp';

const CHAT = 'https://llm.endemicmedia.com/v1/chat/completions';
const state = () => useFlareWorkflowStore.getState();
const node = (id: string) => state().getNode(id)!.data as Record<string, unknown>;

describe('runWorkflow', () => {
  beforeEach(() => {
    state().clear();
    clearApiKey();
    state().loadWorkflow(demoWorkflow());
  });

  it('runs the displayed graph keyless and fills models and output', async () => {
    const { client, calls } = mockHttp((call) =>
      // The judge answers with the number of the response it picks.
      chatAnswer(String(JSON.stringify(call.body)).includes('Response 1') ? '2' : `answer from ${call.body!.model}`)
    );

    await expect(runWorkflow({ httpClient: client })).resolves.toBeNull();

    expect(calls.map((c) => c.url)).toEqual([CHAT, CHAT, CHAT]);
    expect(calls.map((c) => c.body!.model)).toEqual(['auto:fast', 'auto:large', 'auto:fast']);
    expect(calls[0].body!.temperature).toBe(0.7);
    expect(calls.every((c) => !('Authorization' in c.headers))).toBe(true);
    expect(node('model-2').result).toBe('answer from auto:large');
    // The chosen answer itself, unchanged.
    expect(node('output-1').content).toBe('answer from auto:large');
    expect(state().executionState).toBe('completed');
  });

  it('sends a saved key in the header, never in the URL', async () => {
    setApiKey('rk_test');
    const { client, calls } = mockHttp(() => chatAnswer('ok'));
    await runWorkflow({ httpClient: client });
    expect(calls[0].headers.Authorization).toBe('Bearer rk_test');
    expect(calls[0].url).toBe(CHAT);
  });

  it('does not run the edges it does not have', async () => {
    state().removeEdge('input-1--model-2');
    const { client, calls } = mockHttp(() => chatAnswer('ok'));
    await runWorkflow({ httpClient: client });
    expect(calls.map((c) => c.body!.model)).toEqual(['auto:fast']);
  });

  it('shows a failed model on its own node and still answers', async () => {
    const { client } = mockHttp((call) =>
      call.body!.model === 'auto:large' ? failure(404, 'model_not_found') : chatAnswer('ok')
    );
    await expect(runWorkflow({ httpClient: client })).resolves.toBeNull();
    expect(node('model-2').status).toBe('error');
    expect(node('model-2').error).toContain('auto:large');
    expect(node('output-1').content).toBe('ok');
  });

  it('ends in the error state with a message chosen by code', async () => {
    const { client } = mockHttp(() => failure(401, 'invalid_api_key'));
    await expect(runWorkflow({ httpClient: client })).resolves.toMatch(/saved relay key was rejected/);
    expect(state().executionState).toBe('error');
    expect(node('output-1').status).toBe('error');
  });

  it('reports an empty prompt and sends nothing', async () => {
    state().updateNode('input-1', { text: '  ' });
    const { client, calls } = mockHttp(() => chatAnswer('ok'));
    await expect(runWorkflow({ httpClient: client })).resolves.toMatch(/empty/i);
    expect(calls).toHaveLength(0);
  });

  it('refuses a second run and can be cancelled', async () => {
    const { client, calls } = mockHttp(() => new Promise(() => {}));
    client.post.mockImplementation((_url, _body, options) => {
      calls.push({ method: 'POST', url: _url, headers: {} });
      return new Promise((_resolve, reject) =>
        options?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
      );
    });
    const first = runWorkflow({ httpClient: client });
    await expect(runWorkflow({ httpClient: client })).resolves.toBeNull();
    expect(calls).toHaveLength(2);

    cancelRun();
    await expect(first).resolves.toBeNull();
    expect(state().executionState).toBe('idle');
    expect(node('output-1').status).toBe('idle');
    expect(node('output-1').content).toBeNull();
  });
});
