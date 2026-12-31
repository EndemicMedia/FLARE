import { readFile } from 'node:fs/promises';
import { test, expect, open, node, run } from './fixtures';

test.describe('share links', () => {
  test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

  test('Share copies a link that rebuilds the workflow, without run results', async ({ page, context }) => {
    await open(page);
    await node(page, 'input-1').locator('textarea').fill('Shared prompt');
    await run(page);
    await expect(node(page, 'output-1')).toContainText('Answer from');
    await page.getByTitle('Copy shareable link to clipboard').click();
    const link = await page.evaluate(() => navigator.clipboard.readText());
    expect(link).toContain('/FLARE/app/#workflow=');
    const json = decodeURIComponent(Buffer.from(link.split('#workflow=')[1], 'base64').toString());
    expect(json).toContain('Shared prompt');
    expect(json).not.toContain('Answer from');

    const other = await context.newPage();
    await other.goto(link);
    await expect(node(other, 'input-1').locator('textarea')).toHaveValue('Shared prompt');
    await expect(other.locator('.flare-node')).toHaveCount(5);
  });
});

test('a broken link says so and leaves a usable editor', async ({ page }) => {
  await open(page, '#workflow=not-base64!!');
  await expect(page.getByRole('alert')).toContainText('shared link could not be read');
  await expect(page.locator('.flare-node')).toHaveCount(5);
});

test('a reload without a link restores the autosave', async ({ page }) => {
  await open(page);
  await node(page, 'input-1').locator('textarea').fill('Kept across reloads');
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('flare-workflow-autosave')))
    .toContain('Kept across reloads');
  await page.goto('./');
  await expect(node(page, 'input-1').locator('textarea')).toHaveValue('Kept across reloads');
});

test('Save downloads the workflow and Load imports it again', async ({ page }) => {
  await open(page);
  await node(page, 'input-1').locator('textarea').fill('Exported');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /Save$/ }).click(),
  ]);
  const saved = await readFile((await download.path())!, 'utf8');
  expect(JSON.parse(saved).nodes).toHaveLength(5);

  await node(page, 'input-1').locator('textarea').fill('Changed');
  const input = page.locator('#workflow-file-input');
  await input.setInputFiles({ name: 'w.json', mimeType: 'application/json', buffer: Buffer.from(saved) });
  await expect(node(page, 'input-1').locator('textarea')).toHaveValue('Exported');

  await input.setInputFiles({
    name: 'bad.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{"version":"1.0.0","nodes":[{"id":"x","type":"evil"}],"edges":[]}'),
  });
  await expect(page.getByRole('alert')).toContainText('Failed to load workflow');
  await expect(page.locator('.flare-node')).toHaveCount(5);
});

test('saves the workflow as a template and loads it again', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Examples' }).click();
  const dialog = page.getByRole('dialog', { name: 'Examples and templates' });
  await dialog.getByRole('tab', { name: 'My templates' }).click();
  await dialog.getByLabel('Template name').fill('Mine');
  await dialog.getByRole('button', { name: 'Save current' }).click();
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Add output', exact: true }).click();
  await expect(page.locator('.flare-node')).toHaveCount(6);
  await page.getByRole('button', { name: 'Examples' }).click();
  await dialog.getByRole('tab', { name: 'My templates' }).click();
  await dialog.getByRole('button', { name: 'Load' }).click();
  await expect(page.locator('.flare-node')).toHaveCount(5);
});
