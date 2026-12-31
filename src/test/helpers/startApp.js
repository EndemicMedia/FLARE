/**
 * Serve the real app on an ephemeral port with a mock relay.
 */
import axios from 'axios';
import { createApp } from '../../server/createApp.js';
import { serverConfig } from '../../server/globals.js';
import { createMockContext } from './createMockContext.js';

export async function startApp(reply, get, config = {}) {
  const { context, calls } = createMockContext(reply, get);
  const app = createApp(context, { ...serverConfig, imageWait: { intervalMs: 1 }, ...config });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const http = axios.create({
    baseURL: `http://127.0.0.1:${server.address().port}`,
    validateStatus: () => true,
    proxy: false
  });
  const close = () => new Promise((resolve) => {
    server.close(resolve);
    server.closeAllConnections();
  });
  return { app, server, http, calls, close };
}
