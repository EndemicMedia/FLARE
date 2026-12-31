/** The command dock, keyboard use of dialogs, and layout at the supported widths. */
import { test, expect, open, node } from './fixtures';

test('the dock shows what Run executes, and follows the graph', async ({ page }) => {
  await open(page);
  const dock = page.locator('.command-dock');
  await expect(dock.locator('.command-text')).toContainText('model:auto:fast,auto:large temp:0.7 vote');
  await expect(dock).toContainText('Asks 2 models at once, then a judge picks the best one.');
  await node(page, 'input-1').locator('textarea').fill('Changed');
  await expect(dock.locator('.command-text')).toContainText('`Changed`');

  await page.getByRole('button', { name: 'Edit as FLARE text' }).click();
  await expect(page.getByLabel('FLARE command')).toBeFocused();
});

test('a dialog keeps the focus and gives it back', async ({ page }) => {
  await open(page);
  for (const [opener, name] of [
    ['Examples', 'Examples and templates'],
    ['Settings', 'Settings'],
  ]) {
    const button = page.getByRole('button', { name: opener, exact: true });
    await button.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name });
    await expect(dialog).toBeVisible();
    for (const key of ['Shift+Tab', 'Tab', 'Tab', 'Shift+Tab', 'Shift+Tab', 'Shift+Tab']) {
      await page.keyboard.press(key);
      expect(await dialog.evaluate((d) => d.contains(document.activeElement))).toBe(true);
    }
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(button).toBeFocused();
  }
});

test('the model list is used with the keyboard', async ({ page }) => {
  await open(page);
  const button = node(page, 'model-1').locator('.model-selector-button');
  await button.focus();
  await page.keyboard.press('Enter');
  await expect(node(page, 'model-1').locator('.model-option').nth(1)).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(button).toContainText('auto');
  await expect(page.locator('.model-dropdown-menu')).toHaveCount(0);
});

for (const [width, height] of [
  [1440, 900],
  [1280, 720],
  [390, 844],
]) {
  test(`no sideways scrolling at ${width} wide, and Run stays in view`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page);
    const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    expect(await fits()).toBe(true);
    await expect(page.getByRole('button', { name: /Run Workflow/ })).toBeInViewport({ ratio: 1 });
    await page.getByRole('button', { name: /Show Syntax/ }).click();
    await expect(page.getByLabel('FLARE command')).toBeInViewport();
    expect(await fits()).toBe(true);
    await page.getByRole('button', { name: 'Close syntax pane' }).click();
    await page.getByRole('button', { name: 'Examples' }).click();
    expect(await fits()).toBe(true);
  });
}

test('a phone opens on a readable prompt and moves to the result', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  const prompt = node(page, 'input-1');
  await expect.poll(async () => (await prompt.boundingBox())!.width).toBeGreaterThan(280);
  await page.getByRole('button', { name: /Run Workflow/ }).click();
  await expect(node(page, 'output-1').locator('.output-markdown')).toBeInViewport();
});

test('an empty canvas offers a way to start', async ({ page }) => {
  await open(page);
  while ((await page.locator('.react-flow__node').count()) > 0) {
    await page.locator('.react-flow__node .node-close-btn').first().click({ force: true });
  }
  await page.getByRole('button', { name: 'Browse examples' }).click();
  await expect(page.getByRole('dialog', { name: 'Examples and templates' })).toBeVisible();
});
