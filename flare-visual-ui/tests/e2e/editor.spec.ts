import { test, expect, open, node, shareHash } from './fixtures';

test.describe('first load', () => {
  test('serves the demo workflow below /FLARE/app/ without console errors', async ({ page }) => {
    const errors: string[] = [];
    page.on('console', (m) => m.type() === 'error' && errors.push(`${m.text()} ${m.location().url}`));
    await open(page);

    expect(new URL(page.url()).pathname).toBe('/FLARE/app/');
    await expect(page).toHaveTitle(/FLARE Visual Workflow Builder/);
    await expect(page.locator('h1')).toContainText('FLARE Visual Workflow Builder');
    await expect(page.locator('.flare-node')).toHaveCount(5);
    await expect(page.locator('.react-flow__edge')).toHaveCount(5);
    for (const part of ['.react-flow__controls', '.react-flow__minimap', '.react-flow__background']) {
      await expect(page.locator(part)).toBeVisible();
    }
    await expect(page.getByRole('button', { name: /Nested/ })).toHaveCount(0);
    await page.waitForLoadState('networkidle');
    expect(errors).toEqual([]);
  });

  test('switches between light and dark mode', async ({ page }) => {
    await open(page);
    const before = await page.locator('html').getAttribute('class');
    await page.getByRole('button', { name: /Switch to (dark|light) mode/ }).click();
    await expect(page.locator('html')).not.toHaveAttribute('class', before ?? '');
  });
});

test.describe('editing', () => {
  test('adds every node type, removes it with Delete and restores it with undo', async ({ page }) => {
    await open(page);
    // Selected before adding: new nodes are placed at random and may cover it.
    await node(page, 'input-1').locator('.node-header').click();
    await expect(node(page, 'input-1')).toHaveClass(/selected/);
    for (const name of ['Add prompt', 'Add model', 'Add operation', 'Add output', 'Add image']) {
      await page.getByRole('button', { name, exact: true }).click();
    }
    await expect(page.locator('.flare-node')).toHaveCount(10);
    await expect(page.getByText('Nodes: 10')).toBeVisible();

    await page.keyboard.press('Delete');
    await expect(node(page, 'input-1')).toHaveCount(0);
    await page.keyboard.press('Control+z');
    await expect(node(page, 'input-1')).toHaveCount(1);
  });

  test('drags a node', async ({ page }) => {
    await open(page, shareHash([['in', 'textInput', { text: 'x' }]], []));
    await page.waitForTimeout(400); // the initial fit-view animation
    const header = node(page, 'in').locator('.node-header');
    const before = (await header.boundingBox())!;
    await header.hover();
    await page.mouse.down();
    await page.mouse.move(before.x + before.width / 2 + 200, before.y + before.height / 2 + 120, { steps: 8 });
    await page.mouse.up();
    const after = (await header.boundingBox())!;
    expect(after.x - before.x).toBeGreaterThan(50);
  });

  test('offers the relay models, keyless, and changes model, temperature and display mode', async ({ page, relay }) => {
    await open(page);
    const model = node(page, 'model-1');
    await model.locator('.model-selector-button').click();
    await model.getByPlaceholder('Search models...').fill('glm');
    await model.locator('.model-option', { hasText: 'glm-5.3' }).click();
    await expect(model.locator('.model-selector-button')).toContainText('glm-5.3');

    const prompt = node(page, 'input-1');
    await prompt.getByRole('button', { name: /Command options/ }).click();
    await prompt.locator('.temperature-slider').fill('1.3');
    await expect(prompt).toContainText('Temperature: 1.3');
    await expect(prompt).not.toContainText(/Seed|Top-P/);

    const json = node(page, 'output-1').getByRole('button', { name: 'JSON' });
    await json.click();
    await expect(json).toHaveClass(/active/);

    const list = relay.at('/v1/models')[0];
    expect(list.url).toBe('https://llm.endemicmedia.com/v1/models?detail=full');
    expect(list.headers.authorization).toBeUndefined();
  });

  test('selects post-processing operations and input counts per node', async ({ page }) => {
    await open(
      page,
      shareHash(
        [
          ['a', 'postProcessing', { operation: 'vote', inputCount: 2 }],
          ['b', 'postProcessing', { operation: 'vote', inputCount: 2 }, 450],
        ],
        []
      )
    );
    const a = node(page, 'a');
    await expect(a.locator('.operation-chip')).toHaveCount(7);
    for (const name of ['Summarize', 'Majority', 'Combine', 'Difference', 'Expand', 'Filter', 'Vote']) {
      await a.locator('.operation-chip', { hasText: name }).click();
      await expect(a.locator('.operation-chip.selected')).toHaveCount(1);
      await expect(a.locator('.operation-chip.selected')).toContainText(name);
    }
    await a.locator('.operation-chip', { hasText: 'Combine' }).click();
    await expect(a.locator('.operation-description')).toHaveText('Combine all responses with separators');
    await expect(node(page, 'b').locator('.operation-chip.selected')).toContainText('Vote');

    await a.getByTitle('Add input').click();
    await expect(a.locator('.react-flow__handle-left')).toHaveCount(3);
    await a.getByTitle('Remove input').click();
    await expect(a.locator('.react-flow__handle-left')).toHaveCount(2);
  });

  test('a parameter node from a workflow keeps its own value and sets the temperature', async ({ page }) => {
    const parameter = { paramType: 'temperature', value: 0.7, min: 0, max: 2 };
    await open(
      page,
      shareHash(
        [
          ['in', 'textInput', { text: 'Hi' }],
          ['p', 'parameter', parameter, 0, 350],
          ['q', 'parameter', parameter, 700, 350],
          ['m', 'modelQuery', { models: ['auto'] }, 400],
        ],
        [
          ['in', 'm'],
          ['p', 'm'],
        ]
      )
    );
    await node(page, 'p').locator('.parameter-slider').fill('1.5');
    await expect(node(page, 'p').locator('.parameter-value-display')).toHaveText('1.50');
    await expect(node(page, 'q').locator('.parameter-value-display')).toHaveText('0.70');
    await page.getByRole('button', { name: /Show Syntax/ }).click();
    await expect(page.getByLabel('FLARE command')).toHaveValue('{ flare model:auto temp:1.5 `Hi` }');
  });
});

test.describe('styling', () => {
  test("the output node does not take React Flow's built-in output box", async ({ page }) => {
    await open(page);
    await expect(node(page, 'output-1')).toHaveCSS('border-top-width', '0px');
    await expect(node(page, 'output-1')).toHaveCSS('padding-top', '0px');
  });

  test('a model id stays readable in dark mode', async ({ page }) => {
    await open(page);
    await page.getByRole('button', { name: 'Switch to dark mode' }).click();
    const button = node(page, 'model-1').locator('.model-selector-button');
    await expect(button).toContainText('auto:fast'); // not in the mocked list: plain label
    const brightness = () =>
      button.locator('.model-name').evaluate((el) => {
        const [r, g, b] = getComputedStyle(el).color.match(/\d+/g)!.map(Number);
        return (r + g + b) / 3;
      });
    await expect.poll(brightness).toBeGreaterThan(150);
  });
});
