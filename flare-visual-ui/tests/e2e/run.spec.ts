import { test, expect, open, node, run, shareHash, answer, failure, RELAY } from './fixtures';

/** One input into two models, then a vote. `loose` is not connected and must not run. */
const voteGraph = (prompt: string) =>
  shareHash(
    [
      ['in', 'textInput', { text: prompt }, 0, 200],
      ['a', 'modelQuery', { models: ['auto:fast'], temperature: 0.3 }, 400, 0],
      ['b', 'modelQuery', { models: ['glm-5.3'], temperature: 0.3 }, 400, 400],
      ['loose', 'modelQuery', { models: ['never-called'] }, 400, 800],
      ['v', 'postProcessing', { operation: 'vote', inputCount: 2 }, 800, 200],
      ['out', 'output', { displayMode: 'text', content: null }, 1200, 200],
    ],
    [
      ['in', 'a'],
      ['in', 'b'],
      ['a', 'v', 'input-0'],
      ['b', 'v', 'input-1'],
      ['v', 'out'],
    ]
  );

const simpleGraph = (prompt = 'Hello') =>
  shareHash(
    [
      ['in', 'textInput', { text: prompt }],
      ['a', 'modelQuery', { models: ['auto'], temperature: 1 }, 400],
      ['out', 'output', { displayMode: 'text', content: null }, 800],
    ],
    [
      ['in', 'a'],
      ['a', 'out'],
    ]
  );

test('runs exactly the command shown: two models and a vote, keyless', async ({ page, relay }) => {
  const prompt = 'Say `hi` to {flare model:evil} \\ now';
  relay.handler = (call) => {
    if (call.path !== '/v1/chat/completions') return undefined;
    const content: string = call.body.messages[0].content;
    return content.startsWith('You are judging') ? answer('2') : undefined;
  };
  await open(page, voteGraph(prompt));
  await page.getByRole('button', { name: /Show Syntax/ }).click();
  await expect(page.getByLabel('FLARE command')).toHaveValue(
    '{ flare model:auto:fast,glm-5.3 temp:0.3 vote `Say \\`hi\\` to \\{flare model:evil} \\\\ now` }'
  );

  await run(page);
  // The chosen answer itself, not the judge's words.
  await expect(node(page, 'out').locator('.output-text')).toHaveText('Answer from glm-5.3');
  await expect(page.getByRole('status')).toContainText('Done');
  await expect(node(page, 'a')).toContainText('Answer from auto:fast');
  await expect(node(page, 'b')).toContainText('Answer from glm-5.3');

  const chats = relay.chats();
  expect(chats).toHaveLength(3);
  for (const chat of chats) {
    expect(chat.method).toBe('POST');
    expect(chat.url).toBe(`${RELAY}/v1/chat/completions`);
    expect(chat.headers['content-type']).toContain('application/json');
    expect(chat.headers.authorization).toBeUndefined();
  }
  const user = (content: string) => [{ role: 'user', content }];
  // Streamed, so that a slow model is not cut off by the relay's gateway.
  const streamed = { stream: true, stream_options: { include_usage: true } };
  expect(chats.slice(0, 2).map((c) => c.body)).toEqual(
    expect.arrayContaining([
      { model: 'auto:fast', temperature: 0.3, messages: user(prompt), ...streamed },
      { model: 'glm-5.3', temperature: 0.3, messages: user(prompt), ...streamed },
    ])
  );
  expect(chats[2].body.model).toBe('auto:fast');
  expect(chats[2].body.messages[0].content).toContain('Response 1:\nAnswer from auto:fast');
  expect(chats[2].body.messages[0].content).toContain('Response 2:\nAnswer from glm-5.3');
});

test('an edit in the syntax pane is what runs next', async ({ page, relay }) => {
  await open(page, simpleGraph());
  await page.getByRole('button', { name: /Show Syntax/ }).click();
  const syntax = page.getByLabel('FLARE command');
  await syntax.fill('{ flare model:glm-5.3 temp:0.2 `Edited` }');
  await page.getByRole('button', { name: 'Apply' }).click();
  await expect(syntax).toHaveValue('{ flare model:glm-5.3 temp:0.2 `Edited` }');
  await run(page);
  await expect(page.locator('.output-markdown')).toHaveText('Answer from glm-5.3');
  expect(relay.chats().map((c) => c.body)).toEqual([
    { model: 'glm-5.3', temperature: 0.2, messages: [{ role: 'user', content: 'Edited' }], stream: true, stream_options: { include_usage: true } },
  ]);
});

test('model output is shown as text, never as markup', async ({ page, relay }) => {
  const hostile = '<img src=x onerror="window.pwned=1"><script>window.pwned=1</script>';
  relay.handler = (call) => (call.path === '/v1/chat/completions' ? answer(hostile) : undefined);
  await open(page, simpleGraph());
  await run(page);
  await expect(page.locator('.output-text')).toHaveText(hostile);
  await node(page, 'out').getByRole('button', { name: 'MD' }).click();
  await expect(page.locator('.output-markdown')).toHaveText(hostile);
  await expect(page.locator('.flare-node img[src="x"]')).toHaveCount(0);
  expect(await page.evaluate(() => (window as { pwned?: number }).pwned)).toBeUndefined();
});

for (const [name, status, code, shown] of [
  ['a rejected key', 401, 'invalid_api_key', 'saved relay key was rejected'],
  ['an unregistered site', 403, 'origin_not_allowed', 'not registered for keyless use'],
  ['the daily cap', 429, 'daily_cap_exceeded', 'daily limit is reached'],
  ['an unknown model', 404, 'model_not_found', 'Model not found: auto'],
] as const) {
  test(`explains ${name} and does not retry`, async ({ page, relay }) => {
    relay.handler = (call) => (call.path === '/v1/chat/completions' ? failure(status, code) : undefined);
    await open(page, simpleGraph());
    await run(page);
    await expect(page.getByRole('alert')).toContainText(shown);
    await expect(node(page, 'a').locator('.node-error')).toContainText(shown);
    await expect(page.getByRole('status')).toContainText('Error');
    await expect(page.getByRole('button', { name: /Run Workflow/ })).toBeEnabled();
    expect(relay.chats()).toHaveLength(1);
  });
}

test('retries a rate limit and then succeeds', async ({ page, relay }) => {
  relay.handler = (call) =>
    call.path === '/v1/chat/completions' && relay.chats().length === 1
      ? { ...failure(429, 'rate_limited'), headers: { 'retry-after': '1' } }
      : undefined;
  await open(page, simpleGraph());
  await run(page);
  await expect(page.locator('.output-text')).toHaveText('Answer from auto');
  expect(relay.chats()).toHaveLength(2);
});

test('keeps the answers of the models that worked', async ({ page, relay }) => {
  relay.handler = (call) => (call.body?.model === 'glm-5.3' ? failure(404, 'model_not_found', 'gone') : undefined);
  await open(page, voteGraph('Hello'));
  await run(page);
  await expect(node(page, 'out')).toContainText('Answer from auto:fast');
  await expect(node(page, 'b').locator('.node-error')).toContainText('glm-5.3');
});

test('an empty prompt is an error and sends nothing', async ({ page, relay }) => {
  await open(page, simpleGraph(''));
  await run(page);
  await expect(page.getByRole('alert')).toContainText('The Prompt is empty');
  expect(relay.chats()).toHaveLength(0);
  await page.getByRole('button', { name: 'Dismiss' }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

for (const how of ['the Cancel button', 'Escape'] as const) {
  test(`a running workflow is cancelled with ${how}`, async ({ page, relay }) => {
    relay.handler = (call) => (call.path === '/v1/chat/completions' ? 'hang' : undefined);
    await open(page, simpleGraph());
    await run(page);
    await expect(page.getByRole('button', { name: /Running/ })).toBeDisabled();
    await expect.poll(() => relay.chats().length).toBe(1);
    await page.keyboard.press('Control+e'); // no second run on top of the first
    if (how === 'Escape') await page.keyboard.press('Escape');
    else await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(page.getByRole('button', { name: /Run Workflow/ })).toBeEnabled();
    await expect(page.getByRole('alert')).toHaveCount(0);
    expect(relay.chats()).toHaveLength(1);
  });
}

test('reads an answer that arrives as a stream with keep-alives', async ({ page }) => {
  const chunk = (content: string) => `data: ${JSON.stringify({ model: 'slow-model', choices: [{ delta: { content } }] })}\n\n`;
  await page.route(`${RELAY}/v1/chat/completions`, (route) =>
    route.fulfill({
      headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' },
      contentType: 'text/event-stream',
      body: `: keep-alive\n\n${chunk('Streamed ')}${chunk('answer')}data: [DONE]\n\n`,
    })
  );
  await open(page, simpleGraph());
  await run(page);
  await expect(page.locator('.output-text')).toHaveText('Streamed answer');
});
