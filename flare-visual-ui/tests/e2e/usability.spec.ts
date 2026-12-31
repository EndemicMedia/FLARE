import { test, expect, open, node, run, shareHash, failure } from './fixtures';

const chats = '/v1/chat/completions';
const linked = shareHash(
  [
    ['in', 'textInput', { text: 'From a link' }, 0, 0],
    ['a', 'modelQuery', { models: ['auto'] }, 400, 0],
    ['out', 'output', { displayMode: 'text', content: null }, 800, 0],
  ],
  [
    ['in', 'a'],
    ['a', 'out'],
  ]
);

test('a shared link does not replace the saved workflow, which can be restored', async ({ page }) => {
  const saved = () => page.evaluate(() => localStorage.getItem('flare-workflow-autosave'));
  await open(page);
  await node(page, 'input-1').locator('textarea').fill('My own work');
  await expect.poll(saved).toContain('My own work');

  await page.goto('about:blank');
  await open(page, linked);
  await expect(node(page, 'in').locator('textarea')).toHaveValue('From a link');
  await page.waitForTimeout(900);
  expect(await saved()).toContain('My own work');
  expect(await page.evaluate(() => localStorage.getItem('flare_templates'))).toContain('Before the shared link');

  await page.getByRole('button', { name: 'Restore my workflow' }).click();
  await expect(node(page, 'input-1').locator('textarea')).toHaveValue('My own work');
});

test('editing a shared workflow saves it, and reloading one\'s own says nothing', async ({ page }) => {
  await open(page, linked);
  await node(page, 'in').locator('textarea').fill('Edited link');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('flare-workflow-autosave'))).toContain('Edited link');
  await page.reload();
  await expect(node(page, 'in').locator('textarea')).toHaveValue('Edited link');
  await expect(page.getByRole('button', { name: 'Restore my workflow' })).toHaveCount(0);
});

test('the broken link message can be dismissed', async ({ page }) => {
  await open(page, '#workflow=not-base64!!');
  await page.getByRole('button', { name: 'Dismiss' }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('a node is connected with the keyboard alone', async ({ page }) => {
  await open(page, shareHash([['in', 'textInput', { text: 'x' }], ['a', 'modelQuery', { models: ['auto'] }, 400]], []));
  await expect(node(page, 'a')).toContainText('Not connected');
  await node(page, 'in').getByRole('button', { name: 'Connect this prompt' }).press('Enter');
  await page.getByRole('menuitem').first().press('Enter');
  await expect(node(page, 'a')).not.toContainText('Not connected');
});

test('Ctrl+A selects the nodes rather than the text of the page', async ({ page }) => {
  await open(page, linked);
  await page.locator('.react-flow__pane').click({ position: { x: 20, y: 20 } });
  await page.keyboard.press('Control+a');
  await expect(page.locator('.react-flow__node.selected')).toHaveCount(3);
  expect(await page.evaluate(() => window.getSelection()!.toString())).toBe('');
  await page.keyboard.press('Delete');
  await expect(page.locator('.flare-node')).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(page.locator('.flare-node')).toHaveCount(3);
});

test('a node that grows stays on screen and clear of the minimap', async ({ page }) => {
  await open(page);
  const prompt = node(page, 'input-1');
  await prompt.getByRole('button', { name: /Command options/ }).click();
  const canvas = (await page.locator('.react-flow').boundingBox())!;
  await expect
    .poll(async () => {
      const box = (await prompt.boundingBox())!;
      return box.y + box.height <= canvas.y + canvas.height;
    })
    .toBe(true);
});

test('every connection of an operation is drawn after an input is added', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Add model', exact: true }).click();
  await expect(page.locator('.react-flow__edge')).toHaveCount(7);
  await node(page, 'model-1').getByRole('button', { name: 'Duplicate model' }).click();
  await expect(page.locator('.react-flow__edge')).toHaveCount(9);
});

test('one failure is said once per place', async ({ page, relay }) => {
  relay.handler = (call) => (call.path === chats ? failure(401, 'invalid_api_key') : undefined);
  await open(page);
  await run(page);
  await expect(page.getByRole('alert')).toContainText('All models failed: Your saved relay key was rejected');
  await expect(node(page, 'output-1')).toContainText('Not run: no model answered.');
  await expect(node(page, 'vote-1')).toContainText('Not run: no model answered.');
  await expect(node(page, 'model-1').locator('.node-error')).not.toContainText('Failed to query');
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('every toolbar action is in view', async ({ page }) => {
    await open(page);
    for (const name of [/Examples/, /Syntax/, 'Settings']) {
      await expect(page.getByRole('button', { name })).toBeInViewport({ ratio: 1 });
    }
  });
});
