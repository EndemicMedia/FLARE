import { test, expect, open, run } from './fixtures';

const storedKey = () => localStorage.getItem('flareRelayKey');

test('a saved key is sent as a bearer header and can be cleared', async ({ page, relay }) => {
  await open(page);
  await page.getByRole('button', { name: 'Settings' }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await expect(dialog).toContainText('requests are sent keyless');

  await dialog.getByLabel('Relay API key (optional)').fill('sk_not_a_relay_key');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.getByRole('alert')).toContainText('starts with rk_');
  expect(await page.evaluate(storedKey)).toBeNull();

  await dialog.getByLabel('Relay API key (optional)').fill('rk_test_settings');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toContainText('Using your key');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);

  await run(page);
  await expect(page.getByRole('status')).toContainText('Done');
  expect(relay.chats().length).toBeGreaterThan(0);
  for (const chat of relay.chats()) {
    expect(chat.headers.authorization).toBe('Bearer rk_test_settings');
    expect(chat.url).not.toContain('rk_');
    expect(JSON.stringify(chat.body)).not.toContain('rk_');
  }

  await page.getByRole('button', { name: 'Settings' }).click();
  await dialog.getByRole('button', { name: 'Clear' }).click();
  await dialog.getByRole('button', { name: 'Done' }).click();
  expect(await page.evaluate(storedKey)).toBeNull();
  const before = relay.chats().length;
  await run(page);
  await expect.poll(() => relay.chats().length).toBeGreaterThan(before);
  expect(relay.chats().at(-1)!.headers.authorization).toBeUndefined();
});

test('#api_key= is saved, removed from the address and used', async ({ page, relay }) => {
  await open(page, '#api_key=rk_from_hash');
  expect(page.url()).not.toContain('rk_from_hash');
  expect(await page.evaluate(storedKey)).toBe('rk_from_hash');
  await run(page);
  await expect(page.getByRole('status')).toContainText('Done');
  expect(relay.chats()[0].headers.authorization).toBe('Bearer rk_from_hash');
});
