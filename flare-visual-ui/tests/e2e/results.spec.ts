import { test, expect, open, node, run, shareHash, answer, failure } from './fixtures';

const graph = () =>
  shareHash(
    [
      ['in', 'textInput', { text: 'Hello' }],
      ['a', 'modelQuery', { models: ['auto'] }, 400],
      ['out', 'output', { displayMode: 'markdown', content: null }, 800],
    ],
    [
      ['in', 'a'],
      ['a', 'out'],
    ]
  );

const math = 'Area \\(\\pi r^2\\) for $5 to $10.\n\n$$\\sum_{i=1}^{n} i$$';

test('renders math in the output and the reading view, and restores previews on reload', async ({ page, relay }) => {
  relay.handler = (call) => (call.path === '/v1/chat/completions' ? answer(math) : undefined);
  await open(page, graph());
  await run(page);
  const output = node(page, 'out').locator('.output-markdown');
  await expect(output.locator('.katex')).toHaveCount(2);
  await expect(output.locator('.katex-display')).toHaveCount(1);
  await expect(output).toContainText('for $5 to $10.');
  await node(page, 'out').getByRole('button', { name: 'Read' }).click();
  await expect(page.getByRole('dialog', { name: 'Result' }).locator('.katex')).toHaveCount(2);
  await page.getByRole('button', { name: 'Close reading view' }).click();

  await expect(node(page, 'a').locator('.result-text')).toContainText('Area');
  // The autosave is written shortly after the run.
  await expect.poll(() => page.evaluate(() => localStorage.getItem('flare-last-results'))).toContain('"a":');
  await page.reload();
  await expect(node(page, 'a').locator('.result-text')).toContainText('Area');
  await expect(output.locator('.katex')).toHaveCount(2);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  for (const [name, reply, selector] of [
    ['an answer', answer(Array(30).fill('A long line of an answer.').join('\n\n')), '.output-display'],
    ['a failure', failure(400, 'bad_request'), '.node-error'],
  ] as const) {
    test(`brings ${name} into view after a run`, async ({ page, relay }) => {
      relay.handler = (call) => (call.path === '/v1/chat/completions' ? reply : undefined);
      await open(page, graph());
      await run(page);
      await expect(page.locator(`.react-flow__node ${selector}`).first()).toBeInViewport({ ratio: 0.9 });
    });
  }

  test('keeps the run panel off the canvas, so that it covers no result', async ({ page, relay }) => {
    relay.handler = (call) => (call.path === '/v1/chat/completions' ? answer('A line.\n\n'.repeat(60)) : undefined);
    await open(page, graph());
    await run(page);
    const panel = await page.locator('.execution-monitor').boundingBox();
    const canvas = await page.locator('.reactflow-canvas > .react-flow').boundingBox();
    expect(canvas!.y + canvas!.height).toBeLessThanOrEqual(panel!.y);
  });
});
