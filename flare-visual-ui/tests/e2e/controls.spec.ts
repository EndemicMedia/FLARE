/** Every other control of the editor: wiring, editing, keyboard, copy, limits and image settings. */
import type { Locator, Page } from '@playwright/test';
import { test, expect, open, node, run, shareHash, answer } from './fixtures';

const loose = shareHash(
  [
    ['in', 'textInput', { text: 'Wire me' }, 0, 0],
    ['a', 'modelQuery', { models: ['auto'] }, 420, 0],
    ['b', 'modelQuery', { models: ['glm-5.3'] }, 420, 320],
    ['out', 'output', { displayMode: 'text', content: null }, 860, 0],
  ],
  []
);
const chain = shareHash(
  [
    ['in', 'textInput', { text: 'Hello' }, 0, 0],
    ['a', 'modelQuery', { models: ['auto'] }, 420, 0],
    ['out', 'output', { displayMode: 'text', content: null }, 860, 0],
  ],
  [
    ['in', 'a'],
    ['a', 'out'],
  ]
);
const three = shareHash(
  [
    ['in', 'textInput', { text: 'Hello' }, 0, 0],
    ['a', 'modelQuery', { models: ['m1', 'm2', 'm3'] }, 420, 0],
    ['out', 'output', { displayMode: 'text', content: null }, 860, 0],
  ],
  [
    ['in', 'a'],
    ['a', 'out'],
  ]
);

const edges = (page: Page) => page.locator('.react-flow__edge');
const command = (page: Page) => page.locator('.command-dock .command-text');
const handle = (page: Page, id: string, side: 'left' | 'right') =>
  node(page, id).locator(`.react-flow__handle-${side}`);
/** The view animates after a graph is shown: wait until a node stops moving. */
async function settled(locator: Locator) {
  let before = '';
  await expect
    .poll(async () => {
      const now = JSON.stringify(await locator.boundingBox());
      const same = now === before;
      before = now;
      return same;
    }, { intervals: [150] })
    .toBe(true);
}
async function drag(page: Page, from: Locator, to: Locator) {
  const a = (await from.boundingBox())!;
  const b = (await to.boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 });
  await page.mouse.up();
}

test('wires a workflow by dragging between handles and refuses a chain of models', async ({ page, relay }) => {
  await open(page, loose);
  await settled(node(page, 'out'));
  await drag(page, handle(page, 'in', 'right'), handle(page, 'a', 'left'));
  await drag(page, handle(page, 'a', 'right'), handle(page, 'out', 'left'));
  await expect(edges(page)).toHaveCount(2);
  await drag(page, handle(page, 'a', 'right'), handle(page, 'b', 'left'));
  await expect(page.locator('.toast')).toContainText('Models cannot be chained');
  await expect(edges(page)).toHaveCount(2);
  await run(page);
  await expect(node(page, 'out').locator('.output-text')).toHaveText('Answer from auto');
  expect(relay.chats()).toHaveLength(1);
});

test('wires a workflow from the right-click menu of a handle, by keyboard', async ({ page }) => {
  await open(page, loose);
  await settled(node(page, 'out'));
  await handle(page, 'in', 'right').click({ button: 'right' });
  const menu = page.getByRole('menu', { name: 'Connect to' });
  await expect(menu.getByRole('menuitem').first()).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(menu).toHaveCount(0);
  await expect(edges(page)).toHaveCount(1);

  await handle(page, 'out', 'left').click({ button: 'right' });
  await page.getByRole('menu', { name: 'Connect from' }).getByRole('menuitem').first().click();
  await expect(edges(page)).toHaveCount(2);
});

test('Escape and Backspace in an open menu do not cancel the run or delete nodes', async ({ page, relay }) => {
  relay.handler = (call) => (call.path === '/v1/chat/completions' ? 'hang' : undefined);
  await open(page, chain);
  await settled(node(page, 'out'));
  await node(page, 'a').locator('.node-header').click();
  await expect(node(page, 'a')).toHaveClass(/selected/);
  await run(page);
  await expect.poll(() => relay.chats().length).toBe(1);
  const running = page.getByRole('button', { name: /Running/ });

  await handle(page, 'in', 'right').click({ button: 'right' });
  await expect(page.locator('.handle-context-menu')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.handle-context-menu')).toHaveCount(0);
  await expect(running).toBeDisabled();

  const button = node(page, 'a').locator('.model-selector-button');
  await button.click();
  await expect(node(page, 'a').locator('.model-option').first()).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Backspace');
  await expect(node(page, 'a')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(page.locator('.model-dropdown-menu')).toHaveCount(0);
  await expect(running).toBeDisabled();

  // With nothing open, Escape still cancels.
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: /Run Workflow/ })).toBeEnabled();
});

test('deletes a connection with its button, and undoes and redoes it', async ({ page }) => {
  await open(page, chain);
  await settled(node(page, 'out'));
  await edges(page).first().locator('.react-flow__edge-interaction').click({ force: true });
  await page.getByTitle('Delete connection').click();
  await expect(edges(page)).toHaveCount(1);
  await page.keyboard.press('Control+z');
  await expect(edges(page)).toHaveCount(2);
  await page.keyboard.press('Control+y');
  await expect(edges(page)).toHaveCount(1);
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+Shift+Z');
  await expect(edges(page)).toHaveCount(1);
});

test('Ctrl+S saves the workflow to a file', async ({ page }) => {
  await open(page);
  const [download] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Control+s')]);
  expect(download.suggestedFilename()).toBe('workflow.json');
});

test.describe('copying', () => {
  test.use({ permissions: ['clipboard-read', 'clipboard-write'] });
  const clipboard = (page: Page) => page.evaluate(() => navigator.clipboard.readText());

  test('copies the command from the dock and the pane, and the result from the output', async ({ page }) => {
    await open(page, chain);
    const text = '{ flare model:auto `Hello` }';
    await page.getByRole('button', { name: 'Copy command' }).click();
    expect(await clipboard(page)).toBe(text);

    await page.evaluate(() => navigator.clipboard.writeText(''));
    await page.getByRole('button', { name: /Show Syntax/ }).click();
    await page.getByTitle('Copy the command').click();
    expect(await clipboard(page)).toBe(text);

    await run(page);
    await node(page, 'out').getByTitle('Copy to clipboard').click();
    expect(await clipboard(page)).toBe('Answer from auto');
  });
});

test('the Syntax pane reports line and column, reverts, and explains the language', async ({ page, relay }) => {
  await open(page, chain);
  await page.getByRole('button', { name: /Show Syntax/ }).click();
  const pane = page.getByRole('complementary', { name: 'Syntax' });
  const syntax = page.getByLabel('FLARE command');
  await syntax.fill('{ flare model:auto\n  nope `x` }');
  await page.getByRole('button', { name: 'Apply' }).click();
  await expect(pane.getByRole('alert')).toContainText('Line 2, column 3');
  await page.getByRole('button', { name: 'Revert' }).click();
  await expect(syntax).toHaveValue('{ flare model:auto `Hello` }');
  await expect(pane.getByRole('alert')).toHaveCount(0);

  await pane.getByText('Language reference').click();
  for (const part of ['model:a,b', 'temp:0.7', 'max:600', 'system:`…`', 'strict']) {
    await expect(pane.locator('dt', { hasText: part })).toBeVisible();
  }
  expect(relay.chats()).toHaveLength(0);
});

test('two typed commands become two workflows with their own results', async ({ page, relay }) => {
  await open(page, chain);
  await page.getByRole('button', { name: /Show Syntax/ }).click();
  await page.getByLabel('FLARE command').fill('{ flare model:m1 `one` }\n\n{ flare model:m2 `two` }');
  await run(page); // Run applies the draft itself.
  await expect(page.locator('.output-markdown')).toHaveCount(2);
  await expect(page.locator('.output-markdown', { hasText: 'Answer from m1' })).toHaveCount(1);
  await expect(page.locator('.output-markdown', { hasText: 'Answer from m2' })).toHaveCount(1);
  await expect(page.getByLabel('Estimated calls')).toHaveText(/^2 calls?, max \d+$|^≤ 2 calls?$/);
  expect(relay.chats()).toHaveLength(2);
});

test('command settings can be taken back to the defaults', async ({ page, relay }) => {
  await open(
    page,
    shareHash(
      [
        ['in', 'textInput', { text: 'Hi', temperature: 0.3 }, 0, 0],
        ['a', 'modelQuery', { models: ['a'] }, 420, 0],
        ['b', 'modelQuery', { models: ['b'] }, 420, 320],
        ['v', 'postProcessing', { operation: 'vote', inputCount: 2, model: 'glm-5.3' }, 840, 0],
      ],
      [
        ['in', 'a'],
        ['in', 'b'],
        ['a', 'v', 'input-0'],
        ['b', 'v', 'input-1'],
      ]
    )
  );
  await expect(command(page)).toHaveText('{ flare model:a,b temp:0.3 vote:glm-5.3 `Hi` }');
  await node(page, 'in').getByRole('button', { name: /Command options/ }).click();
  await node(page, 'in').getByRole('button', { name: 'Use the default' }).click();
  await node(page, 'v').locator('.model-selector-button').click();
  await node(page, 'v').locator('.model-option', { hasText: 'First model that answered' }).click();
  await expect(command(page)).toHaveText('{ flare model:a,b vote `Hi` }');

  relay.handler = (call) =>
    call.body?.messages[0].content.startsWith('You are judging') ? answer('1') : undefined;
  await run(page);
  // Without an Output, the last operation shows the result.
  await expect(node(page, 'v').locator('.result-content')).toHaveText('Answer from a');
  expect(relay.chats().map((c) => c.body.temperature)).toEqual([1, 1, expect.any(Number)]);
  expect(relay.chats()[2].body.model).toBe('a');

  await node(page, 'v').locator('.model-selector-button').click();
  await expect(node(page, 'v').locator('.model-option.selected')).toHaveText('First model that answered');
});

test('the parallel-calls limit holds, is kept, and can be restored', async ({ page, relay }) => {
  relay.handler = (call) => (call.path === '/v1/chat/completions' ? 'hang' : undefined);
  await open(page, three);
  await page.getByRole('button', { name: 'Settings' }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await dialog.getByText('Run limits').click();
  await dialog.getByLabel(/Calls at the same time/).fill('1');
  await dialog.getByRole('button', { name: 'Done' }).click();
  await run(page);
  await expect.poll(() => relay.chats().length).toBe(1);
  await page.waitForTimeout(300);
  expect(relay.chats()).toHaveLength(1);
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();

  await page.reload();
  await page.getByRole('button', { name: 'Settings' }).click();
  await dialog.getByText('Run limits').click();
  await expect(dialog.getByLabel(/Calls at the same time/)).toHaveValue('1');
  await dialog.getByRole('button', { name: 'Restore the defaults' }).click();
  await expect(dialog.getByLabel(/Calls at the same time/)).toHaveValue('4');
  await expect(dialog.getByLabel(/Most model calls per command/)).toHaveValue('20');
});

test('a limit can be cleared and typed again', async ({ page }) => {
  await open(page, three);
  await page.getByRole('button', { name: 'Settings' }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await dialog.getByText('Run limits').click();
  const calls = dialog.getByLabel(/Most model calls per command/);
  await calls.focus();
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Backspace');
  await expect(calls).toHaveValue('');
  await page.keyboard.type('35');
  await expect(calls).toHaveValue('35');
  // Out of range is corrected when the field is left.
  await calls.fill('500');
  await calls.blur();
  await expect(calls).toHaveValue('100');
});

test('the execution panel can be closed, and the run details show each answer', async ({ page }) => {
  await open(page, chain);
  await run(page);
  const out = node(page, 'out');
  await out.locator('.run-details > summary').click();
  await out.locator('.run-details li details > summary').click();
  await expect(out.locator('.run-details li details')).toContainText('Answer from auto');
  await page.getByRole('button', { name: 'Close execution panel' }).click();
  await expect(page.locator('.execution-monitor')).toHaveCount(0);
  await expect(out.locator('.output-text')).toHaveText('Answer from auto');
});

test('the gallery filters by category and says when nothing matches', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Examples' }).click();
  const dialog = page.getByRole('dialog', { name: 'Examples and templates' });
  const cards = dialog.locator('.gallery-card');
  const total = await cards.count();
  await dialog.getByRole('button', { name: 'Code', exact: true }).click();
  await expect(cards.first()).toContainText('Code,');
  const code = await cards.count();
  expect(code).toBeGreaterThan(0);
  expect(code).toBeLessThan(total);
  await dialog.getByRole('button', { name: 'All', exact: true }).click();
  await expect(cards).toHaveCount(total);
  await dialog.getByLabel('Search examples').fill('nothing like this');
  await expect(dialog).toContainText('No example matches.');
});

test('deletes a saved template', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Examples' }).click();
  const dialog = page.getByRole('dialog', { name: 'Examples and templates' });
  await dialog.getByRole('tab', { name: 'My templates' }).click();
  await dialog.getByLabel('Template name').fill('Short lived');
  await dialog.getByRole('button', { name: 'Save current' }).click();
  await dialog.getByRole('button', { name: 'Delete template Short lived' }).click();
  await expect(dialog).toContainText('Nothing saved yet');
  expect(await page.evaluate(() => localStorage.getItem('flare_templates'))).toBe('[]');
});

test('builds a workflow from an empty canvas with the toolbar', async ({ page }) => {
  await open(page, shareHash([['in', 'textInput', { text: 'x' }]], []));
  await node(page, 'in').locator('.node-close-btn').click({ force: true });
  await page.getByRole('button', { name: 'Add a prompt' }).click();
  await expect(page.locator('.react-flow__node-textInput')).toHaveCount(1);
});

test('image size, seed and prompt of an image node are sent', async ({ page, relay }) => {
  const params = { prompt: {}, width: {}, height: {}, seed: {} };
  relay.handler = (call) =>
    call.path === '/v1/media/models'
      ? { json: { data: [{ id: 'img-model', endpoints: ['/v1/image'], modality: 'image', params }] } }
      : undefined;
  await open(page, shareHash([['img', 'imageGeneration', { model: 'img-model' }, 0, 0]], []));
  const image = node(page, 'img');
  await image.getByPlaceholder('Describe the image to generate...').fill('A harbour');
  await image.getByTitle('Portrait (720x1280)').click();
  await image.getByRole('button', { name: /Advanced Options/ }).click();
  const width = image.locator('input[type="number"]').first();
  await expect(width).toHaveValue('720');
  // Cleared and typed again, then rounded to a multiple of 16.
  await width.focus();
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Backspace');
  await expect(width).toHaveValue('');
  await page.keyboard.type('500');
  await width.blur();
  await expect(width).toHaveValue('496');
  await image.getByPlaceholder('0 (default)').fill('7');
  await run(page);
  await expect(image.locator('img')).toHaveAttribute('src', /^blob:/, { timeout: 15000 });
  expect(relay.at('/v1/image')[0].body).toEqual({
    prompt: 'A harbour',
    model: 'img-model',
    width: 496,
    height: 1280,
    seed: 7,
  });
});

test('offers the routing aliases when the model list cannot be read', async ({ page, relay }) => {
  relay.handler = (call) => (call.path === '/v1/models' ? 'abort' : undefined);
  await open(page, chain);
  const model = node(page, 'a');
  await model.locator('.model-selector-button').click();
  await model.locator('.model-option', { hasText: 'auto:large' }).click();
  await expect(command(page)).toHaveText('{ flare model:auto:large `Hello` }');
});

test('loading an example over a workflow can be undone', async ({ page }) => {
  await open(page, chain);
  await page.getByRole('button', { name: 'Examples' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Load' }).first().click();
  await expect(command(page)).not.toHaveText('{ flare model:auto `Hello` }');
  await page.keyboard.press('Control+z');
  await expect(command(page)).toHaveText('{ flare model:auto `Hello` }');
});
