import { describe, it, expect, beforeEach } from 'vitest';
import { useFlareWorkflowStore } from '../../../store/flareWorkflowStore';
import { runWorkflow } from '../../../utils/runWorkflow';
import { parseFlareToGraph } from '../../../utils/flareToGraph';
import { compileGraphToFlare } from '../../../utils/graphToFlare';
import { stepSummary, toStepRun } from '../../../utils/runReport';
import { clearApiKey } from '../../../engine/apiKey';
import { mockHttp, chatAnswer } from './mockHttp';
import type { RunDetails } from '../../../types/run';

const state = () => useFlareWorkflowStore.getState();

describe('honest runs', () => {
  beforeEach(() => {
    state().clear();
    clearApiKey();
  });

  const load = (command: string) => {
    const { nodes, edges } = parseFlareToGraph(command, 'f');
    state().loadWorkflow({ version: '1.0.0', nodes, edges });
  };

  it('keeps exact through the graph', () => {
    load('{ flare model:a exact `Q` }');
    expect(compileGraphToFlare(state().nodes, state().edges).flareCommand).toBe('{ flare model:a exact `Q` }');
  });

  it('says on the output that another model answered', async () => {
    load('{ flare model:a `Q` }');
    const { client } = mockHttp((call) => chatAnswer(call.body!.model === 'a' ? '' : 'there'));
    await expect(runWorkflow({ httpClient: client })).resolves.toBeNull();
    const data = state().getNode('f-0-output')!.data as { details: RunDetails; warning: string };
    expect(data.details.status).toBe('degraded');
    expect(data.details.models[0]).toMatchObject({ substituted: true });
    expect(data.warning).toMatch(/was asked instead/);
  });

  it('says why a vote on identical answers was skipped', () => {
    const step = toStepRun({ operation: 'vote', outcome: 'skipped', reason: 'identical', choice: { candidate: 0 } });
    expect(step.chosen).toBeUndefined();
    expect(stepSummary(step)).toBe('Skipped: the answers were identical.');
  });
});
