import { test as base, expect, type Page, type Route } from '@playwright/test';

export const RELAY = 'https://llm.endemicmedia.com';
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-expose-headers': 'x-broker-model, retry-after, x-ratelimit-reset',
};
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpcxwAAAABJRU5ErkJggg==',
  'base64'
);

export interface Call {
  method: string;
  url: string;
  path: string;
  headers: Record<string, string>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: any;
}

export interface Reply {
  status?: number;
  json?: unknown;
  headers?: Record<string, string>;
}

/** Return undefined for the default answer, 'hang' to never answer, 'abort' for a network error. */
type Handler = (call: Call) => Reply | 'hang' | 'abort' | undefined;

export const answer = (content: string): Reply => ({
  json: { model: 'served-model', choices: [{ message: { content }, finish_reason: 'stop' }] },
});

export const failure = (status: number, code: string, message = code): Reply => ({
  status,
  json: { error: { type: 'error', code, message } },
});

export class MockRelay {
  calls: Call[] = [];
  blocked: string[] = [];
  handler: Handler = () => undefined;

  chats = () => this.calls.filter((c) => c.path === '/v1/chat/completions');
  at = (path: string) => this.calls.filter((c) => c.path === path);

  private defaults(call: Call): Reply {
    switch (call.path) {
      case '/v1/models':
        return { json: { data: [{ id: 'auto', owned_by: 'relay' }, { id: 'glm-5.3', owned_by: 'zai' }] } };
      case '/v1/media/models':
        return {
          json: {
            data: [
              {
                id: 'img-model',
                endpoints: ['/v1/image'],
                modality: 'image',
                params: { prompt: {}, width: {}, height: {}, seed: {} },
              },
              {
                id: 'workers-ai/@cf/black-forest-labs/flux-1-schnell',
                endpoints: ['/v1/image'],
                modality: 'image',
                params: { prompt: {}, steps: {} },
              },
            ],
          },
        };
      case '/v1/chat/completions':
        return answer(`Answer from ${call.body.model}`);
      case '/v1/image':
        return { status: 202, json: { id: 'mj_1', status: 'queued', poll_url: '/v1/media/jobs/mj_1' } };
      case '/v1/media/jobs/mj_1':
        return { json: { id: 'mj_1', status: 'succeeded', artifacts: [{ id: 'art_1' }] } };
      case '/v1/media/jobs/mj_1/cancel':
        return { json: { id: 'mj_1', status: 'cancelled' } };
      default:
        return failure(404, 'not_found');
    }
  }

  async handle(route: Route): Promise<void> {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== RELAY) {
      this.blocked.push(request.url());
      return route.abort();
    }
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const call: Call = {
      method: request.method(),
      url: request.url(),
      path: url.pathname,
      headers: await request.allHeaders(),
      body: request.postData() ? JSON.parse(request.postData()!) : null,
    };
    this.calls.push(call);
    const custom = this.handler(call);
    if (custom === 'hang') return;
    if (custom === 'abort') return route.abort('connectionfailed');
    if (!custom && call.path === '/v1/media/artifacts/art_1') {
      return route.fulfill({ headers: CORS, contentType: 'image/png', body: PNG });
    }
    const reply = custom ?? this.defaults(call);
    await route.fulfill({
      status: reply.status ?? 200,
      headers: { ...CORS, ...reply.headers },
      contentType: 'application/json',
      body: JSON.stringify(reply.json ?? {}),
    });
  }
}

export const test = base.extend<{ relay: MockRelay; pageErrors: string[] }>({
  // Automatic: no test can reach the network, and none may raise a page error.
  relay: [
    async ({ context }, use) => {
      const relay = new MockRelay();
      await context.route(
        (url) => url.hostname !== 'localhost',
        (route) => relay.handle(route)
      );
      await use(relay);
      expect(relay.blocked, 'requests to hosts other than the relay').toEqual([]);
    },
    { auto: true },
  ],
  pageErrors: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await use(errors);
      expect(errors, 'uncaught page errors').toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };

type NodeSpec = [id: string, type: string, data: Record<string, unknown>, x?: number, y?: number];

/** A share link for a hand-made graph, in the format the app writes. */
export function shareHash(nodes: NodeSpec[], edges: [string, string, string?][]): string {
  const workflow = {
    version: '1.0.0',
    nodes: nodes.map(([id, type, data, x = 0, y = 0]) => ({ id, type, position: { x, y }, data })),
    edges: edges.map(([source, target, targetHandle = 'input']) => ({
      id: `${source}--${target}`,
      source,
      sourceHandle: 'output',
      target,
      targetHandle,
    })),
  };
  return `#workflow=${Buffer.from(encodeURIComponent(JSON.stringify(workflow))).toString('base64')}`;
}

export async function open(page: Page, hash = ''): Promise<void> {
  await page.goto(`./${hash}`);
  await expect(page.locator('.flare-node').first()).toBeVisible();
}

export const node = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);
export const run = (page: Page) => page.getByRole('button', { name: /Run Workflow/ }).click();
