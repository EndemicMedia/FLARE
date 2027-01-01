import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { restoreResults, saveResults } from '../../utils/lastResults';
import { exportWorkflow, encodeWorkflowToURL, decodeWorkflowFromURL } from '../../utils/workflowPersistence';
import { stripRuntimeState } from '../../utils/sanitizeWorkflow';
import type { FlareNode } from '../../types/nodes';

const position = { x: 0, y: 0 };
const ran = [
  { id: 'm', type: 'modelQuery', position, data: { models: ['auto'], result: 'preview', report: [{ model: 'auto', ok: true }] } },
  { id: 'p', type: 'postProcessing', position, data: { operation: 'sum', result: 'summary', report: [{ operation: 'sum' }] } },
  { id: 'o', type: 'output', position, data: { displayMode: 'text', content: 'final' } },
] as unknown as FlareNode[];
const blank = () => ({ version: '1.0.0', nodes: stripRuntimeState(ran), edges: [] });

describe('results across a reload', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it('restores the output and each model preview', () => {
    saveResults(ran, []);
    const [model, operation, output] = restoreResults(blank()).nodes;
    expect(model.data).toMatchObject({ result: 'preview', report: [{ ok: true }] });
    expect(operation.data).toMatchObject({ result: 'summary', report: [{ operation: 'sum' }] });
    expect(output.data).toMatchObject({ content: 'final' });
  });

  it('keeps only the output when storage is nearly full, and no older results when it is full', () => {
    const write = Storage.prototype.setItem;
    let room = Infinity;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
      if (value.length > room) throw new DOMException('full', 'QuotaExceededError');
      write.call(this, key, value);
    });
    saveResults(ran, []);
    room = localStorage.getItem('flare-last-results')!.length - 1;
    saveResults(ran, []);
    const [model, , output] = restoreResults(blank()).nodes;
    expect(model.data).not.toHaveProperty('result');
    expect(output.data).toMatchObject({ content: 'final' });
    room = 0;
    saveResults(ran, []);
    expect(localStorage.getItem('flare-last-results')).toBeNull();
  });

  it('leaves them out of saved files and share links', () => {
    expect(exportWorkflow(ran, [])).not.toMatch(/preview|final|summary/);
    const shared = decodeWorkflowFromURL(encodeWorkflowToURL(ran, []));
    expect(JSON.stringify(shared)).not.toMatch(/preview|final|summary/);
  });
});
