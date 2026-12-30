import { expect } from 'chai';
import { startApp } from '../helpers/startApp.js';

const FLUX = 'workers-ai/@cf/black-forest-labs/flux-1-schnell';
const MEDIA_MODELS = { data: [{ id: FLUX, modality: 'image', endpoints: ['/v1/image'], params: { prompt: {}, steps: {} } }] };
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
          ? MEDIA_MODELS
          : { id: 'mj_1', status: 'succeeded', artifacts: [{ id: 'art_1', public_url: PUBLIC_URL }] }
      }));
    });
    after(() => app.close());

    it('submits, polls and returns the public URL', async () => {
      const res = await app.http.post('/generate-image', { prompt: 'a lighthouse', model: 'auto', width: 1000, seed: 3 });
      expect(res.status).to.equal(200);
      expect(res.data).to.include({ success: true, imageUrl: PUBLIC_URL, width: 1008, height: 1024 });
      const [start, poll] = app.calls;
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

    it('rejects a bad prompt, size or count without calling the relay', async () => {
      const before = app.calls.length;
      for (const body of [{}, { prompt: 'x', width: 10 }, { prompt: 'x', count: 5 }, { prompt: 'x', count: 1.5 }]) {
        expect((await app.http.post('/generate-image', body)).status).to.equal(400);
      }
      expect(app.calls.length).to.equal(before);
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
});
