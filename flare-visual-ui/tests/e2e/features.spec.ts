/** The 2.0 features, reached and configured through the editor. */
import { test, expect, open, node, run, shareHash, answer, type Reply } from './fixtures';

const chats = '/v1/chat/completions';
const graph = shareHash(
  [
    ['in', 'textInput', { text: 'Which sort?' }, 0, 0],
    ['a', 'modelQuery', { models: ['auto'] }, 420, 0],
    ['b', 'modelQuery', { models: ['glm-5.3'] }, 420, 320],
    ['v', 'postProcessing', { operation: 'vote', inputCount: 2 }, 840, 0],
    ['out', 'output', { displayMode: 'markdown', content: null }, 1260, 0],
  ],
  [
    ['in', 'a'],
    ['in', 'b'],
    ['a', 'v', 'input-0'],
    ['b', 'v', 'input-1'],
    ['v', 'out'],
  ]
);

const served = (content: string): Reply => ({
  json: {
    model: 'served-model',
    choices: [{ message: { content }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 6, completion_tokens: 4, total_tokens: 10 },
  },
});
const isJudge = (content: string) => content.startsWith('You are judging');

test('command settings, a typed model id and a judge model reach the relay', async ({ page, relay }) => {
  relay.handler = (call) =>
    call.path === chats ? served(isJudge(call.body.messages[0].content) ? '2' : `**From** ${call.body.model}`) : undefined;
  await open(page, graph);

  const prompt = node(page, 'in');
  await prompt.getByRole('button', { name: /Command options/ }).click();
  await prompt.locator('.temperature-slider').fill('0.2');
  await prompt.getByRole('spinbutton').fill('600');
  await prompt.getByLabel('System prompt').fill('Be brief.');
  await prompt.getByRole('checkbox', { name: /^Strict/ }).check();

  const model = node(page, 'a');
  await model.locator('.model-selector-button').click();
  await model.getByLabel('Search or type a model id').fill('my/model@local');
  await model.getByLabel('Search or type a model id').press('Enter');

  const vote = node(page, 'v');
  await vote.getByRole('button', { name: /First model that answered/ }).click();
  await vote.getByLabel('Search or type a model id').fill('glm');
  await vote.locator('.model-option', { hasText: 'glm-5.3' }).click();

  await page.getByRole('button', { name: /Show Syntax/ }).click();
  await expect(page.getByLabel('FLARE command')).toHaveValue(
    '{ flare model:my/model@local,glm-5.3 temp:0.2 max:600 system:`Be brief.` strict vote:glm-5.3 `Which sort?` }'
  );
  await expect(page.getByLabel('Estimated calls')).toHaveText(/^3 calls?, max \d+$|^≤ 3 calls?$/);
  await run(page);

  const out = node(page, 'out');
  await expect(out.locator('.output-markdown strong')).toHaveText('From');
  await expect(out.locator('.output-markdown')).toHaveText('From glm-5.3');
  expect(relay.chats()[0].body).toEqual({
    model: 'my/model@local',
    temperature: 0.2,
    max_tokens: 600,
    messages: [
      { role: 'system', content: 'Be brief.' },
      { role: 'user', content: 'Which sort?' },
    ],
    stream: true,
    stream_options: { include_usage: true },
  });
  expect(relay.chats()[2].body.model).toBe('glm-5.3');

  // What happened: winner, answering model, usage and status.
  await expect(node(page, 'v')).toContainText('Chose answer 2 (served-model), returned unchanged.');
  await expect(node(page, 'b')).toContainText('Vote winner');
  await expect(node(page, 'a')).toContainText('answered by served-model · 10 tokens');
  await expect(out.locator('.run-details > summary')).toContainText('3 calls · 30 tokens');
  await out.locator('.run-details > summary').click();
  await expect(out.locator('.run-details')).toContainText('1. my/model@local');
  await expect(page.getByRole('status')).toContainText('3 calls · 30 tokens');
});

test('progress shows which calls are done while the run goes on', async ({ page, relay }) => {
  relay.handler = (call) => (call.body?.model === 'glm-5.3' ? 'hang' : undefined);
  await open(page, graph);
  await run(page);
  await expect(node(page, 'a').locator('.result-text')).toHaveText('Answer from auto');
  await expect(node(page, 'v').locator('.flare-node')).toHaveClass(/queued/);
  await expect(page.getByRole('progressbar', { name: 'Model calls' })).toHaveAttribute('aria-valuenow', '1');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByRole('progressbar')).toHaveCount(0);
});

test('a degraded run says so, and a strict one fails', async ({ page, relay }) => {
  relay.handler = (call) =>
    call.path === chats && isJudge(call.body.messages[0].content) ? answer('I cannot say') : undefined;
  await open(page, graph);
  await run(page);
  await expect(node(page, 'out').locator('.status-badge').first()).toHaveText('Degraded');
  await expect(page.getByRole('status')).toContainText('Done, degraded');
  await expect(node(page, 'out').getByRole('note')).toContainText('Vote failed');

  await node(page, 'in').getByRole('button', { name: /Command options/ }).click();
  await node(page, 'in').getByRole('checkbox', { name: /^Strict/ }).check();
  await run(page);
  await expect(page.getByRole('alert').filter({ hasText: 'Strict mode' })).toBeVisible();
});

test('asking a model again adds a call to the estimate, and the limit blocks the run', async ({ page, relay }) => {
  await open(page, graph);
  const estimate = page.getByLabel('Estimated calls');
  await expect(estimate).toHaveText(/^3 calls?, max \d+$|^≤ 3 calls?$/);
  await node(page, 'a').getByRole('button', { name: 'Duplicate model' }).click();
  await expect(estimate).toHaveText(/^4 calls?, max \d+$|^≤ 4 calls?$/);

  await page.getByRole('button', { name: 'Settings' }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await dialog.getByText('Run limits').click();
  await dialog.getByLabel(/Most model calls per command/).fill('3');
  await dialog.getByRole('button', { name: 'Done' }).click();

  await expect(estimate).toHaveText('4 calls, limit 3');
  await expect(page.getByRole('button', { name: /Run Workflow/ })).toBeDisabled();
  await page.keyboard.press('Control+e');
  await expect(page.getByRole('alert')).toContainText('more than the limit of 3');
  expect(relay.chats()).toHaveLength(0);
});

test('searches the examples, loads one and runs it', async ({ page, relay }) => {
  relay.handler = (call) =>
    call.path === chats ? answer(isJudge(call.body.messages[0].content) ? '1' : 'An answer') : undefined;
  await open(page);
  await page.getByRole('button', { name: 'Examples' }).click();
  const dialog = page.getByRole('dialog', { name: 'Examples and templates' });
  await expect(dialog.getByRole('button', { name: 'Load' }).first()).toBeVisible();
  await dialog.getByLabel('Search examples').fill('nearly sorted');
  await expect(dialog.getByRole('button', { name: 'Load' })).toHaveCount(1);
  await dialog.getByRole('button', { name: 'Load' }).click();
  await expect(dialog).toHaveCount(0);

  await page.getByRole('button', { name: /Show Syntax/ }).click();
  await expect(page.getByLabel('FLARE command')).toHaveValue(/nearly sorted/);
  await run(page);
  await expect(page.locator('.output-markdown')).toHaveText('An answer');
  expect(relay.chats().length).toBeGreaterThan(1);
});

test('image settings follow what the model lists', async ({ page, relay }) => {
  relay.handler = (call) =>
    call.path === '/v1/media/models'
      ? {
          json: {
            data: [
              {
                id: 'img-model',
                endpoints: ['/v1/image'],
                params: { prompt: {}, steps: { type: 'integer', min: 1, max: 8 }, format: { values: ['png', 'webp'] } },
              },
            ],
          },
        }
      : undefined;
  await open(
    page,
    shareHash(
      [
        ['in', 'textInput', { text: 'A lighthouse' }],
        ['img', 'imageGeneration', { model: 'img-model' }, 400],
        ['out', 'output', { displayMode: 'text', content: null }, 900],
      ],
      [
        ['in', 'img'],
        ['img', 'out'],
      ]
    )
  );
  const image = node(page, 'img');
  await image.getByRole('button', { name: /Advanced Options/ }).click();
  await image.getByLabel('Steps').fill('4');
  await image.getByLabel('Format').selectOption('webp');
  await run(page);
  await expect(node(page, 'out').locator('img')).toHaveAttribute('src', /^blob:/, { timeout: 15000 });
  expect(relay.at('/v1/image')[0].body).toEqual({ prompt: 'A lighthouse', model: 'img-model', steps: 4, format: 'webp' });
});
