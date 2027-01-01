import { describe, it, expect } from 'vitest';
import { fetchAvailableModels, fetchImageModels } from '../../../services/modelService';
import { imageExtras } from '../../../services/modelService';
import { mockHttp, failure } from './mockHttp';

describe('model service', () => {
  it('maps the relay list with aliases first', async () => {
    const { client, calls } = mockHttp(() => ({
      status: 200,
      data: { data: [{ id: 'glm-5.3', owned_by: 'synthetic' }, { id: 'auto', owned_by: 'relay' }] },
    }));
    const models = await fetchAvailableModels(client);
    expect(calls[0].url).toBe('https://llm.endemicmedia.com/v1/models?detail=full');
    expect(models.map((m) => [m.id, m.provider, m.isAlias])).toEqual([
      ['auto', 'relay', true],
      ['glm-5.3', 'synthetic', false],
    ]);
  });

  it('falls back to the routing aliases only', async () => {
    const { client } = mockHttp(() => failure(401, 'missing_api_key'));
    expect((await fetchAvailableModels(client)).map((m) => m.id)).toEqual(['auto', 'auto:fast', 'auto:large']);
  });

  it('lists only image models for the image node', async () => {
    const { client } = mockHttp(() => ({
      status: 200,
      data: { data: [{ id: 'img', endpoints: ['/v1/image'] }, { id: 'tts', endpoints: ['/v1/audio'] }] },
    }));
    expect((await fetchImageModels(client)).map((m) => m.id)).toEqual([
      'workers-ai/@cf/black-forest-labs/flux-1-schnell',
      'auto',
      'img',
    ]);
  });
});

describe('the auto image model', () => {
  it('offers a size only when a listed model takes one', async () => {
    const auto = async (...params: object[]) => {
      const data = params.map((p, i) => ({ id: `m${i}`, endpoints: ['/v1/image'], params: p }));
      const { client } = mockHttp(() => ({ status: 200, data: { data } }));
      return (await fetchImageModels(client)).find((m) => m.id === 'auto');
    };
    expect(await auto({ steps: {} })).toMatchObject({ sizable: false, seedable: false });
    expect(await auto({ steps: {} }, { width: {}, seed: {} })).toMatchObject({ sizable: true, seedable: true });
    expect(await auto()).toMatchObject({ sizable: true });
  });
});

describe('image model parameters', () => {
  it('describes what a form can be built from, and leaves out what is set elsewhere', () => {
    expect(
      imageExtras({
        prompt: { type: 'string' },
        width: { type: 'integer' },
        image: { type: 'string' },
        mask_x: { type: 'integer' },
        steps: {},
        quality: { type: 'integer', min: 1, max: 100, default: 85 },
        format: { values: ['png', 'webp'] },
        unknown_thing: {},
      })
    ).toEqual([
      { name: 'steps', type: 'integer' },
      { name: 'quality', type: 'integer', min: 1, max: 100, default: 85 },
      { name: 'format', type: 'string', options: ['png', 'webp'] },
    ]);
  });
});
