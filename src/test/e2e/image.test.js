import { expect } from 'chai';
import { startApp } from '../helpers/startApp.js';

const FLUX = 'workers-ai/@cf/black-forest-labs/flux-1-schnell';
const MEDIA_MODELS = { data: [{ id: FLUX, modality: 'image', endpoints: ['/v1/image'], params: { prompt: {}, steps: {} } }, { id: 'tts', modality: 'audio', endpoints: ['/v1/audio'] }] };
const GPU = { id: 'gpu', modality: 'image', endpoints: ['/v1/image'], params: { width: {}, height: {}, seed: {} } };
const PUBLIC_URL = 'https://relay.test/v1/media/public/token/image-0.webp';

const accept = (body, url) => ({
  status: 202,
  data: { id: 'mj_1', poll_url: '/v1/media/jobs/mj_1', status: 'queued', url }
});

describe('POST /generate-image (mock relay)', () => {
  describe('a successful job', () => {
    let app;
    before(async () => {
      app = await startApp(accept, (url) => ({
        status: 200,
        data: url.endsWith('/v1/media/models')
          ? { data: [...MEDIA_MODELS.data, GPU] }
          : { id: 'mj_1', status: 'succeeded', artifacts: [{ id: 'art_1', public_url: PUBLIC_URL }] }
      }));
    });
    after(() => app.close());

    it('submits, polls and returns the public URL', async () => {
      const res = await app.http.post('/generate-image', { prompt: 'a lighthouse', model: 'auto', width: 1000, seed: 3 });
      expect(res.status).to.equal(200);
      expect(res.data).to.include({ success: true, imageUrl: PUBLIC_URL, width: 1008, height: 1024 });
      const [start, poll] = app.calls.filter((c) => !c.url.endsWith('/v1/media/models'));
      expect(start.url).to.equal('https://relay.test/v1/image');
      expect(start.body).to.include({ prompt: 'a lighthouse', publish: true, seed: 3 });
      expect(poll.url).to.equal('https://relay.test/v1/media/jobs/mj_1');
    });

    it('defaults to the fast model and sends only what it takes', async () => {
      const from = app.calls.length;
      const res = await app.http.post('/generate-image', { prompt: 'x', seed: 3 });
      expect(res.status).to.equal(200);
      const start = app.calls.slice(from).find((c) => c.url === 'https://relay.test/v1/image');
      expect(start.body).to.deep.equal({ prompt: 'x', model: FLUX, publish: true });
      expect(res.data.width).to.equal(undefined);
    });

    it('returns a list for count > 1', async () => {
      const res = await app.http.post('/generate-image', { prompt: 'x', model: 'auto', count: 2 });
      expect(res.data.count).to.equal(2);
      expect(res.data.images).to.have.lengthOf(2);
    });

    it('numbers the images when no seed is given, for a model that takes one', async () => {
      const seeds = async (body) => {
        const from = app.calls.length;
        await app.http.post('/generate-image', { prompt: 'x', ...body });
        return app.calls.slice(from).filter((c) => c.url === 'https://relay.test/v1/image').map((c) => c.body.seed).sort();
      };
      const [first, ...rest] = await seeds({ model: 'gpu', count: 3 });
      expect(rest).to.deep.equal([first + 1, first + 2]);
      expect(await seeds({ model: 'gpu' })).to.deep.equal([undefined]);
      // The default model takes none, and `auto` may be routed to it.
      expect(await seeds({ count: 2 })).to.deep.equal([undefined, undefined]);
      expect(await seeds({ model: 'auto', count: 2 })).to.deep.equal([undefined, undefined]);
    });

    it('rejects a model that is not a string or not an image model', async () => {
      const from = app.calls.length;
      for (const model of [null, 5, '', 'tts']) {
        const res = await app.http.post('/generate-image', { prompt: 'x', model });
        expect(res.status, String(model)).to.equal(400);
        expect(res.data.success).to.be.false;
      }
      expect(app.calls.slice(from).filter((c) => c.method === 'POST')).to.be.empty;
    });

    it('fetches the model list once for all requests and images', async () => {
      await app.http.post('/generate-image', { prompt: 'x', count: 3 });
      await app.http.post('/generate-image', { prompt: 'x' });
      expect(app.calls.filter((c) => c.url.endsWith('/v1/media/models'))).to.have.lengthOf(1);
    });

    it('rejects a bad prompt, size or count without calling the relay', async () => {
      const before = app.calls.length;
      for (const body of [{}, { prompt: 'x', width: 10 }, { prompt: 'x', count: 5 }, { prompt: 'x', count: 1.5 }]) {
        expect((await app.http.post('/generate-image', body)).status).to.equal(400);
      }
      expect(app.calls.length).to.equal(before);
    });
  });

  describe('auto routed to a model of fixed size', () => {
    let app;
    before(async () => {
      app = await startApp(
        (body, url) => ('width' in body
          ? { status: 400, data: { error: { code: 'invalid_param', message: '"width" does not apply' } } }
          : accept(body, url)),
        (url) => ({
          status: 200,
          data: url.endsWith('/v1/media/models')
            ? { data: [GPU] }
            : { id: 'mj_1', status: 'succeeded', artifacts: [{ id: 'art_1', public_url: PUBLIC_URL }] }
        })
      );
    });
    after(() => app.close());

    it('asks again without the size and reports none', async () => {
      const res = await app.http.post('/generate-image', { prompt: 'x', model: 'auto' });
      expect(res.status).to.equal(200);
      expect(res.data.width).to.equal(undefined);
      const sent = app.calls.filter((c) => c.method === 'POST').map((c) => 'width' in c.body);
      expect(sent).to.deep.equal([true, false]);
    });
  });

  describe('a failed job', () => {
    let app;
    before(async () => {
      app = await startApp(accept, () => ({
        status: 200,
        data: { id: 'mj_1', status: 'failed', error: { code: 'out_of_memory', message: 'too large' } }
      }));
    });
    after(() => app.close());

    it('does not report success', async () => {
      const res = await app.http.post('/generate-image', { prompt: 'x', model: 'auto' });
      expect(res.status).to.equal(502);
      expect(res.data).to.include({ success: false, code: 'out_of_memory', error: 'too large' });
    });
  });

  it('answers 400 for a model the relay does not have', async () => {
    const app = await startApp(
      () => ({ status: 404, data: { error: { code: 'model_not_found', message: 'no such model' } } }),
      () => ({ status: 200, data: MEDIA_MODELS })
    );
    try {
      const res = await app.http.post('/generate-image', { prompt: 'x', model: 'typo' });
      expect(res.status).to.equal(400);
      expect(res.data).to.include({ success: false, code: 'model_not_found' });
    } finally {
      await app.close();
    }
  });
});
