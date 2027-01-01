import { describe, it, expect, vi } from 'vitest';
import { startImageJob, supportedSettings } from '../relay/settings.js';
import { parseMediaModelList } from '../relay/models.js';
import { FlareApiError } from '../relay/errors.js';

const models = (...params: object[]) =>
  parseMediaModelList({ data: params.map((p, i) => ({ id: `m${i}`, modality: 'image', params: p })) });
const size = { width: 1024, height: 1024 };

describe('settings of an image job', () => {
  it('gives auto what any listed image model takes', () => {
    expect(supportedSettings(models({ steps: {} }), 'auto', size)).toEqual({});
    expect(supportedSettings(models({ steps: {} }, { width: {} }), 'auto', size)).toEqual({ width: 1024 });
    expect(supportedSettings([], 'auto', size)).toEqual(size);
  });

  it('repeats a refused auto request without settings, and no other', async () => {
    const startJob = vi.fn(async (_kind: string, body: object) => {
      if ('width' in body) throw new FlareApiError({ code: 'invalid_param', status: 400, message: 'no width' });
      return { id: 'j', pollUrl: '/j', status: 'queued' };
    });
    const started = await startImageJob({ startJob }, { prompt: 'x', model: 'auto' }, size);
    expect(started.settings).toEqual({});
    expect(startJob).toHaveBeenLastCalledWith('image', { prompt: 'x', model: 'auto' }, {});
    await expect(startImageJob({ startJob }, { prompt: 'x', model: 'm0' }, size)).rejects.toThrow('no width');
    expect(startJob).toHaveBeenCalledTimes(3);
  });
});
