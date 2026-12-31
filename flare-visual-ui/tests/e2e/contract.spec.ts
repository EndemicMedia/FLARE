/**
 * The editor and the backend must ask the relay for the same things, and give the
 * same result, for the same command.
 *
 * The editor runs in the browser against the mocked relay; the real Express app
 * (`src/`) runs in the test process against the same mock answers. Needs the root
 * dependencies (`npm ci`) and a current `packages/core/dist` (`npm run build:core`).
 */
import type { Locator, Page } from '@playwright/test';
import { test, expect, open, run, RELAY, type Call, type MockRelay, type Reply } from './fixtures';
import { examples } from '../../../packages/core/src/examples/index';
import { startApp } from '../../../src/test/helpers/startApp.js';
import { createContext, estimateCalls, parseFlare, printFlare } from '../../../packages/core/dist/index.js';

const CHATS = '/v1/chat/completions';
const KEY = 'rk_test'; // the key of the backend's mock context

interface ChatBody {
  model: string;
  messages: { role: string; content: string }[];
}

/** One deterministic relay for both sides. `broken*` models fail. */
function relayAnswer(body: ChatBody): { status: number; data: unknown } {
  if (body.model.startsWith('broken')) {
    return { status: 404, data: { error: { type: 'error', code: 'model_not_found', message: 'gone' } } };
  }
  const prompt = body.messages.map((m) => m.content).join('\n');
  const content = prompt.startsWith('You are judging')
    ? '2'
    : `A reasonably long answer from ${body.model}, to a request of ${prompt.length} characters.`;
  return { status: 200, data: { model: body.model, choices: [{ message: { content }, finish_reason: 'stop' }] } };
}

const mockEditor = (relay: MockRelay) => {
  relay.handler = (call): Reply | undefined => {
    if (call.path !== CHATS) return undefined;
    const { status, data } = relayAnswer(call.body);
    return { status, json: data };
  };
};

const backend = () => startApp((body: ChatBody) => relayAnswer(body), undefined, {});

/** What a request asks of the relay, without the host and the headers the HTTP client adds. */
interface Asked {
  path: string;
  authorization?: string;
  body: unknown;
}

const asked = (url: string, headers: Record<string, string>, body: unknown): Asked => ({
  path: new URL(url).pathname,
  authorization: headers.authorization ?? headers.Authorization,
  body,
});
const fromEditor = (calls: Call[]) => calls.map((c) => asked(c.url, c.headers, c.body));
const fromBackend = (calls: { url: string; headers: Record<string, string>; body: unknown }[]) =>
  calls.map((c) => asked(c.url, c.headers, c.body));
const sorted = (requests: Asked[]) => [...requests].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));

/** Model calls run in parallel, so their order is free; operations run one after another. */
function expectSameRequests(editor: Asked[], server: Asked[], models: number) {
  expect(sorted(editor.slice(0, models))).toEqual(sorted(server.slice(0, models)));
  expect(editor.slice(models)).toEqual(server.slice(models));
}

async function prepare(page: Page, relay: MockRelay) {
  mockEditor(relay);
  await page.addInitScript((key) => localStorage.setItem('flareRelayKey', key), KEY);
  await open(page);
}

const output = (page: Page): Locator => page.locator('.react-flow__node-output').last();

async function runToEnd(page: Page) {
  await output(page).getByRole('button', { name: 'Text', exact: true }).click();
  await run(page);
  await expect(page.getByRole('status')).toContainText('Done');
}

async function typeCommand(page: Page, text: string) {
  await page.getByRole('button', { name: /Show Syntax/ }).click();
  await page.getByLabel('FLARE command').fill(text);
  await page.getByRole('button', { name: 'Apply' }).click();
  await expect(page.getByRole('button', { name: 'Apply' })).toHaveCount(0);
}

/** Run the editor's graph and the same command on the backend, then compare. */
async function compare(page: Page, relay: MockRelay, command: string) {
  await runToEnd(page);
  const app = await backend();
  try {
    const estimate = await app.http.post('/estimate', { command });
    expect(estimate.data.success).toBe(true);
    const response = await app.http.post('/process-flare', { command });
    expect(response.data).toMatchObject({ success: true });

    const editor = fromEditor(relay.chats());
    expectSameRequests(editor, fromBackend(app.calls), parseFlare(command).model.length);
    expect(await output(page).locator('.output-text').textContent()).toBe(response.data.result);
    await expect(output(page).locator('.status-badge').first()).toHaveText(
      response.data.status === 'ok' ? 'OK' : 'Degraded'
    );
  } finally {
    await app.close();
  }
}

test('both default to the same relay', () => {
  expect(createContext({ apiKey: KEY }).provider.baseUrl).toBe(RELAY);
});

test.describe('every gallery example', () => {
  for (const example of examples) {
    test(`${example.id} loads, runs and asks the relay what the backend asks`, async ({ page, relay }) => {
      await prepare(page, relay);
      await page.getByRole('button', { name: 'Examples' }).click();
      const dialog = page.getByRole('dialog', { name: 'Examples and templates' });
      const card = dialog
        .locator('.gallery-card')
        .filter({ has: page.getByRole('heading', { name: example.title, exact: true }) });
      const calls = estimateCalls(example.command).total;
      await expect(card).toContainText(example.description);
      await expect(card).toContainText(`≤ ${calls} call`);
      await card.getByRole('button', { name: 'Load' }).click();
      await expect(dialog).toHaveCount(0);

      // What is shown, and will run, is the example itself.
      await page.getByRole('button', { name: /Show Syntax/ }).click();
      await expect(page.getByLabel('FLARE command')).toHaveValue(printFlare(parseFlare(example.command)));
      await page.getByRole('button', { name: 'Close syntax pane' }).click();
      await expect(page.getByLabel('Estimated calls')).toHaveText(new RegExp(`^(≤ ${calls} calls?|${calls} calls?, max \\d+)$`));

      await compare(page, relay, example.command);
      // The mock answers one model the same way each time, and identical answers need no judge.
      const { model, operations } = parseFlare(example.command);
      const same = model.length > 1 && new Set(model).size === 1 && operations[0]?.name === 'vote';
      expect(relay.chats()).toHaveLength(same ? calls - 1 : calls);
    });
  }

  test('the gallery holds every core example and the image starter', async ({ page }) => {
    await open(page);
    await page.getByRole('button', { name: 'Examples' }).click();
    await expect(page.locator('.gallery-card')).toHaveCount(examples.length + 1);
  });

  test('the image starter loads and generates a picture', async ({ page, relay }) => {
    await open(page);
    await page.getByRole('button', { name: 'Examples' }).click();
    await page
      .locator('.gallery-card')
      .filter({ has: page.getByRole('heading', { name: 'Image generator' }) })
      .getByRole('button', { name: 'Load' })
      .click();
    await run(page);
    await expect(page.locator('.react-flow__node-output img')).toHaveAttribute('src', /^blob:/, { timeout: 15000 });
    expect(relay.at('/v1/image')[0].body.prompt).toBe('A beautiful sunset over mountains');
    expect(relay.chats()).toHaveLength(0);
  });
});

test.describe('typed commands', () => {
  const tick = '`';
  const cases: [string, string][] = [
    ['only a prompt', '{ flare `Hi` }'],
    ['every setting', '{ flare model:auto,auto,auto temp:0 max:64 system:`Say \\`little\\`.` strict vote:glm-5.3 `What? \\{ not a command }` }'],
    ['combined answers', '{ flare model:a,b temp:1.337 comb `x` }'],
    ['no operation', '{ flare model:a,b `x` }'],
    ['repeated operations', '{ flare model:a,b,c filter sum:m vote sum vote:n exp diff `x` }'],
    ['padded and multi-line text', `{ flare model:a,b system:${tick}  Be kind.  ${tick} vote ${tick}  Zeile eins\n\n  zwei: 50 % "quoted" ü 漢  ${tick} }`],
    ['old parameter name and model ids', '{ flare model:openai,mistral temperature:0.5 sum `x` }'],
    ['twelve models in order', '{ flare model:m1,m2,m3,m4,m5,m6,m7,m8,m9,m10,m11,m12 vote `x` }'],
    ['a failed model', '{ flare model:broken,a,b vote `x` }'],
    ['a failed operation model', '{ flare model:a,b sum:broken `x` }'],
  ];

  for (const [name, command] of cases) {
    test(name, async ({ page, relay }) => {
      await prepare(page, relay);
      await typeCommand(page, command);
      await compare(page, relay, command);
    });
  }

  test('two commands ask what the backend asks for the same document', async ({ page, relay }) => {
    const document = '{ flare model:a,b vote `first` }\n\n{ flare model:c temp:0.2 `second` }';
    await prepare(page, relay);
    await typeCommand(page, document);
    await run(page);
    await expect(page.getByRole('status')).toContainText('Done');
    const app = await backend();
    try {
      const response = await app.http.post('/process-text', { text: document });
      expect(response.data).toMatchObject({ success: true, status: 'ok' });
      expect(sorted(fromEditor(relay.chats()))).toEqual(sorted(fromBackend(app.calls)));
      const shown = await page.locator('.react-flow__node-output .output-markdown').allTextContents();
      const results = response.data.commands.map((c: { result: string }) => c.result);
      expect(shown.map((s) => s.trim()).sort()).toEqual([...results].sort());
    } finally {
      await app.close();
    }
  });
});

test('an image is asked for the same way, but for the public URL the backend needs', async ({ page, relay }) => {
  await prepare(page, relay);
  await page.getByRole('button', { name: 'Examples' }).click();
  await page
    .locator('.gallery-card')
    .filter({ has: page.getByRole('heading', { name: 'Image generator' }) })
    .getByRole('button', { name: 'Load' })
    .click();
  await run(page);
  await expect(page.locator('.react-flow__node-output img')).toBeVisible({ timeout: 15000 });
  const editorBody = relay.at('/v1/image')[0].body;

  // The same model list as the editor was given.
  const media: unknown = await page.evaluate((url) => fetch(url).then((r) => r.json()), `${RELAY}/v1/media/models`);
  const app = await startApp(
    (_body: unknown, url: string) =>
      url.endsWith('/v1/image') ? { status: 202, data: { id: 'mj_1', status: 'queued' } } : 'unused',
    (url: string) =>
      url.endsWith('/v1/media/jobs/mj_1')
        ? { status: 200, data: { id: 'mj_1', status: 'succeeded', artifacts: [{ id: 'a', public_url: 'https://cdn/a.png' }] } }
        : { status: 200, data: media },
    {}
  );
  try {
    const response = await app.http.post('/generate-image', { prompt: editorBody.prompt });
    expect(response.data).toMatchObject({ success: true });
    const sent = app.calls.find((c: { url: string }) => c.url.endsWith('/v1/image'))!.body;
    expect(sent).toEqual({ ...editorBody, publish: true });
  } finally {
    await app.close();
  }
});
