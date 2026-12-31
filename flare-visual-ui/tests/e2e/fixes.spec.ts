import { test, expect, open, node, run, shareHash, answer, failure } from './fixtures';

const chain = (text = 'Hello') =>
  shareHash(
    [
      ['in', 'textInput', { text }, 0, 0],
      ['a', 'modelQuery', { models: ['auto'] }, 400, 0],
      ['out', 'output', { displayMode: 'text', content: null }, 800, 0],
    ],
    [
      ['in', 'a'],
      ['a', 'out'],
    ]
  );
const chats = '/v1/chat/completions';

test('shows compiler errors and warnings, and runs nothing it cannot express', async ({ page, relay }) => {
  await open(
    page,
    shareHash(
      [
        ['in', 'textInput', { text: 'x' }],
        ['a', 'modelQuery', { models: ['auto'] }, 400],
        ['b', 'modelQuery', { models: ['glm-5.3'] }, 800],
      ],
      [
        ['in', 'a'],
        ['a', 'b'],
      ]
    )
  );
  await page.getByRole('button', { name: /Show Syntax/ }).click();
  await expect(page.getByLabel('Warnings')).toContainText('no output node');
  await run(page);
  await expect(page.getByRole('alert').filter({ hasText: 'Chaining' })).toHaveCount(2);
  expect(relay.chats()).toHaveLength(0);
});

test('Run with an invalid typed command does not run the old graph', async ({ page, relay }) => {
  await open(page, chain());
  await page.getByRole('button', { name: /Show Syntax/ }).click();
  await page.getByLabel('FLARE command').fill('{ flare nonsense');
  await run(page);
  await expect(page.getByRole('alert').filter({ hasText: 'Not run' })).toBeVisible();
  expect(relay.chats()).toHaveLength(0);
  // Gone once the draft is reverted.
  await page.getByRole('button', { name: 'Revert' }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('a failed vote is visible', async ({ page, relay }) => {
  relay.handler = (call) =>
    call.path === chats && call.body.messages[0].content.startsWith('You are judging')
      ? failure(404, 'model_not_found')
      : undefined;
  await open(page);
  await run(page);
  await expect(node(page, 'output-1').getByRole('note')).toContainText('Vote failed');
});

test('answers keep their line breaks, scroll, can be selected, and do not drag the node', async ({ page, relay }) => {
  const long = Array.from({ length: 80 }, (_, i) => `line ${i}`).join('\n');
  relay.handler = (call) => (call.path === chats ? answer(long) : undefined);
  await open(page, chain());
  await run(page);
  const result = node(page, 'a').locator('.result-text');
  await expect(result).toHaveCSS('user-select', 'text');
  await expect(result).toHaveCSS('white-space', 'pre-wrap');
  await expect(result).toHaveClass(/nodrag nowheel/);
  expect(await result.evaluate((el) => el.clientHeight <= 200 && el.scrollHeight > el.clientHeight)).toBe(true);
  // Rendered markdown keeps each line on its own.
  await node(page, 'out').getByRole('button', { name: 'MD' }).click();
  await expect(page.locator('.output-markdown br')).toHaveCount(79);
  await expect(node(page, 'in').locator('textarea')).toHaveClass(/nodrag nowheel/);

  // Dragging over the answer selects text, the wheel scrolls it, and the node stays put.
  await node(page, 'out').getByRole('button', { name: 'Text' }).click();
  const before = await node(page, 'a').boundingBox();
  const box = (await result.boundingBox())!;
  await page.mouse.move(box.x + 5, box.y + 5);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 5 });
  await page.mouse.up();
  expect(await page.evaluate(() => window.getSelection()!.toString())).toContain('line');
  await page.mouse.wheel(0, 200);
  await expect.poll(() => result.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  expect(await node(page, 'a').boundingBox()).toMatchObject({ x: before!.x, y: before!.y });
});

test('Ctrl+E and Ctrl+Z work while typing in a node', async ({ page, relay }) => {
  await open(page, chain());
  const prompt = node(page, 'in').locator('textarea');
  await prompt.fill('Changed');
  await prompt.press('Control+z');
  await expect(prompt).toHaveValue('Hello');
  await prompt.press('Control+y');
  await expect(prompt).toHaveValue('Changed');
  const download = page.waitForEvent('download');
  await prompt.press('Control+s');
  await download;
  await prompt.press('Control+e');
  await expect.poll(() => relay.chats().length).toBe(1);
});

test('undo in the model search box leaves the graph alone', async ({ page }) => {
  await open(page, chain());
  const prompt = node(page, 'in').locator('textarea');
  await prompt.fill('Changed');
  await node(page, 'a').locator('.model-selector-button').click();
  const search = page.getByPlaceholder('Search models...');
  await search.pressSequentially('glm');
  await search.press('Control+z');
  await expect(prompt).toHaveValue('Changed');
});

test('a run error dropped by an edit does not come back', async ({ page, relay }) => {
  relay.handler = (call) => (call.path === chats ? failure(500, 'server_error') : undefined);
  await open(page, chain());
  await run(page);
  const alert = page.getByRole('alert');
  await expect(alert.first()).toBeVisible();
  const prompt = node(page, 'in').locator('textarea');
  await prompt.fill('Other');
  await expect(alert).toHaveCount(0);
  await prompt.fill('Hello');
  await expect(prompt).toHaveValue('Hello');
  await expect(alert).toHaveCount(0);
});

test('the model list closes on Escape and on a canvas click', async ({ page }) => {
  await open(page, chain());
  const button = node(page, 'a').locator('.model-selector-button');
  const menu = page.locator('.model-dropdown-menu');
  await button.click();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await button.click();
  await page.locator('.react-flow__pane').click({ position: { x: 20, y: 20 } });
  await expect(menu).toHaveCount(0);
});

const overlaps = (page: import('@playwright/test').Page) =>
  page.locator('.react-flow__node').evaluateAll((nodes) => {
    const boxes = nodes.map((n) => n.getBoundingClientRect());
    return boxes.some((a, i) =>
      boxes.slice(i + 1).some((b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom)
    );
  });

test('new nodes do not overlap, and Auto Layout keeps everything on screen', async ({ page }) => {
  await open(page, chain());
  for (const name of ['Add model', 'Add model', 'Add output', 'Add prompt']) {
    await page.getByRole('button', { name, exact: true }).click();
  }
  await expect(page.locator('.flare-node')).toHaveCount(7);
  expect(await overlaps(page)).toBe(false);
  await page.getByRole('button', { name: /Auto Layout/ }).click();
  await page.waitForTimeout(600);
  expect(await overlaps(page)).toBe(false);
  const canvas = (await page.locator('.react-flow').boundingBox())!;
  for (const box of await page.locator('.react-flow__node').all()) {
    const b = (await box.boundingBox())!;
    expect(b.y).toBeGreaterThanOrEqual(canvas.y);
    expect(b.y + b.height).toBeLessThanOrEqual(canvas.y + canvas.height);
  }
});

test('the Syntax pane covers neither the output nor the execution panel', async ({ page }) => {
  await open(page);
  await run(page);
  await page.getByRole('button', { name: /Show Syntax/ }).click();
  await page.waitForTimeout(600);
  const pane = (await page.getByLabel('FLARE command').boundingBox())!;
  for (const target of [node(page, 'output-1'), page.getByRole('status')]) {
    const box = (await target.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(pane.x);
  }
});

test('the image preset compiles without complaint and names no internal types', async ({ page }) => {
  await open(page, shareHash([['img', 'imageGeneration', { prompt: 'a cat', model: 'auto' }]], []));
  await page.getByRole('button', { name: /Show Syntax/ }).click();
  await expect(page.getByLabel('FLARE command')).toHaveValue('');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await run(page);
  await expect(page.getByRole('status')).toContainText('Image');
  await expect(page.getByRole('status')).not.toContainText('imageGeneration');
});

test('a new model node does not change the temperature, and values show as written', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Add model', exact: true }).click();
  await page.getByRole('button', { name: /Show Syntax/ }).click();
  await expect(page.getByLabel('FLARE command')).toHaveValue(/temp:0\.7 vote/);
  await page.getByLabel('FLARE command').fill('{ flare model:auto temp:0.25 `x` }');
  await page.getByRole('button', { name: 'Apply' }).click();
  const prompt = page.locator('.text-input-node').first();
  await prompt.getByRole('button', { name: /Command options/ }).click();
  await expect(prompt).toContainText('Temperature: 0.25');
});

test('the command settings show that a Temperature node decides', async ({ page }) => {
  await open(
    page,
    shareHash(
      [
        ['in', 'textInput', { text: 'x' }],
        ['p', 'parameter', { paramType: 'temperature', value: 1.5, min: 0, max: 2 }, 0, 400],
        ['a', 'modelQuery', { models: ['auto'], temperature: 0.7 }, 400],
      ],
      [
        ['in', 'a'],
        ['p', 'a'],
      ]
    )
  );
  const prompt = node(page, 'in');
  await prompt.getByRole('button', { name: /Command options/ }).click();
  await expect(prompt).toContainText('Set by the Temperature node');
  await expect(prompt.locator('.temperature-slider')).toBeDisabled();
});

test('the model list opens upwards near the bottom of the window', async ({ page }) => {
  await open(page, chain());
  await page.setViewportSize({ width: 1600, height: 520 });
  await page.waitForTimeout(400);
  const button = node(page, 'a').locator('.model-selector-button');
  await page.mouse.move(800, 300);
  const from = (await node(page, 'a').locator('.node-header').boundingBox())!;
  await page.mouse.move(from.x + 40, from.y + 10);
  await page.mouse.down();
  await page.mouse.move(from.x + 40, 390, { steps: 8 });
  await page.mouse.up();
  await button.click();
  await expect(page.locator('.model-dropdown-menu')).toHaveClass(/opens-up/);
});
