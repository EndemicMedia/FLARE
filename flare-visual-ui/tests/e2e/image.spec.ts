import { test, expect, open, node, run, shareHash, failure, RELAY } from './fixtures';

const imageGraph = shareHash(
  [
    ['in', 'textInput', { text: 'A lighthouse' }],
    ['img', 'imageGeneration', { model: 'auto', width: 1280, height: 720 }, 400],
    ['out', 'output', { displayMode: 'text', content: null }, 900],
  ],
  [
    ['in', 'img'],
    ['img', 'out'],
  ]
);

test('starts a job, polls it and shows the downloaded artifact', async ({ page, relay }) => {
  await open(page, imageGraph);
  await run(page);
  await expect(node(page, 'out').locator('img')).toHaveAttribute('src', /^blob:/, { timeout: 15000 });
  await expect(node(page, 'img').locator('img')).toHaveAttribute('src', /^blob:/);
  await expect
    .poll(() => node(page, 'out').locator('img').evaluate((i: HTMLImageElement) => i.naturalWidth))
    .toBe(1);

  const jobCalls = relay.calls.filter((c) => !c.path.endsWith('/models'));
  expect(jobCalls.map((c) => `${c.method} ${c.url}`)).toEqual([
    `POST ${RELAY}/v1/image`,
    `GET ${RELAY}/v1/media/jobs/mj_1`,
    `GET ${RELAY}/v1/media/artifacts/art_1`,
  ]);
  expect(jobCalls[0].body).toEqual({ prompt: 'A lighthouse', model: 'auto', width: 1280, height: 720 });
  for (const call of jobCalls) expect(call.headers.authorization).toBeUndefined();
});

test('shows why a job failed', async ({ page, relay }) => {
  relay.handler = (call) =>
    call.path === '/v1/media/jobs/mj_1'
      ? { json: { id: 'mj_1', status: 'failed', error: { code: 'job_failed', message: 'GPU fell over' } } }
      : undefined;
  await open(page, imageGraph);
  await run(page);
  await expect(node(page, 'img').locator('.node-error')).toContainText('GPU fell over', { timeout: 15000 });
  await expect(page.getByRole('alert')).toContainText('GPU fell over');
  await expect(node(page, 'out').locator('img')).toHaveCount(0);
});

test('shows a refused job', async ({ page, relay }) => {
  relay.handler = (call) => (call.path === '/v1/image' ? failure(403, 'origin_not_allowed') : undefined);
  await open(page, imageGraph);
  await run(page);
  await expect(page.getByRole('alert')).toContainText('not registered for keyless use');
});

test('Cancel on the node stops the job on the relay', async ({ page, relay }) => {
  relay.handler = (call) =>
    call.path === '/v1/media/jobs/mj_1' ? { json: { id: 'mj_1', status: 'running' } } : undefined;
  await open(page, imageGraph);
  await run(page);
  await expect.poll(() => relay.at('/v1/media/jobs/mj_1').length, { timeout: 15000 }).toBeGreaterThan(0);
  await node(page, 'img').getByRole('button', { name: 'Cancel' }).click();
  await expect.poll(() => relay.at('/v1/media/jobs/mj_1/cancel').length).toBe(1);
  await expect(page.getByRole('button', { name: /Run Workflow/ })).toBeEnabled();
  await expect(node(page, 'img').locator('.node-error')).toHaveCount(0);
});

test('the default model renders at a fixed size, so none is offered or sent', async ({ page, relay }) => {
  await open(page);
  await page.getByRole('button', { name: '+ Image Gen' }).click();
  const added = page.locator('.react-flow__node-imageGeneration');
  await expect(added.locator('select')).toHaveValue('workers-ai/@cf/black-forest-labs/flux-1-schnell');
  await expect(added).toContainText('fixed size');
  await expect(added.locator('.size-preset-btn')).toHaveCount(0);
  await added.locator('select').selectOption('auto');
  await expect(added.locator('.size-preset-btn')).toHaveCount(4);
  expect(relay.at('/v1/image')).toHaveLength(0);
});
