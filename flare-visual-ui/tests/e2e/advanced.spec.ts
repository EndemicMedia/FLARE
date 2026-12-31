/** Streaming, going on early, reading view, reload, names and escalation in the built editor. */
import { test, expect, open, node, run, shareHash } from './fixtures';

const graph = shareHash(
  [
    ['in', 'textInput', { text: 'Which sort?' }, 0, 0],
    ['a', 'modelQuery', { models: ['auto'] }, 420, 0],
    ['b', 'modelQuery', { models: ['glm-5.3'] }, 420, 320],
    ['out', 'output', { displayMode: 'markdown', content: null }, 840, 0],
  ],
  [
    ['in', 'a'],
    ['in', 'b'],
    ['a', 'out'],
    ['b', 'out'],
  ]
);

test('answers show as they arrive, and the run can go on with them', async ({ page, relay }) => {
  relay.handler = (call) => (call.body?.model === 'glm-5.3' ? 'hang' : undefined);
  await open(page, graph);
  await run(page);
  const out = node(page, 'out');
  await expect(out.locator('.live-answers')).toContainText('Answer from auto');
  await expect(page.locator('.monitor-elapsed')).toBeVisible();
  await page.getByRole('button', { name: 'Use the answers so far' }).click();
  await expect(out.locator('.output-markdown')).toContainText('Answer from auto');
  await expect(out).toContainText('Degraded');
  expect(relay.chats()).toHaveLength(2);
});

test('the result can be read large and survives a reload', async ({ page }) => {
  await open(page, graph);
  await run(page);
  const out = node(page, 'out');
  await out.getByRole('button', { name: 'Read' }).click();
  const reading = page.getByRole('dialog', { name: 'Result' });
  await expect(reading).toContainText('Answer from glm-5.3');
  await page.keyboard.press('Escape');
  await expect(reading).toHaveCount(0);
  // The autosave is written shortly after the run.
  await expect.poll(() => page.evaluate(() => localStorage.getItem('flare-last-results'))).toContain('glm-5.3');
  await page.reload();
  await expect(node(page, 'out').locator('.output-markdown')).toContainText('Answer from glm-5.3');
});

test('a name and a quick first try are set on the prompt', async ({ page }) => {
  await open(page, graph);
  const prompt = node(page, 'in');
  await prompt.getByRole('button', { name: /Command options/ }).click();
  await prompt.getByLabel('Name of the result').fill('sort');
  await prompt.getByLabel('Ask the connected models').selectOption('agree');
  await page.getByRole('button', { name: /Show Syntax/ }).click();
  await expect(page.getByLabel('FLARE command')).toHaveValue(
    '{ flare let:sort first:auto:fast,auto:small model:auto,glm-5.3 `Which sort?` }'
  );
  await expect(page.getByLabel('Estimated calls')).toHaveText(/^4 calls?, max \d+$|^≤ 4 calls?$/);
});
