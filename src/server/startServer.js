// START: startServer function
/**
 * Listen, and shut down gracefully on SIGTERM or SIGINT. A second signal exits
 * at once.
 */
import { createApp } from './createApp.js';
import { createShutdown } from './createShutdown.js';
import { createContext } from '../../packages/core/dist/index.js';

export function startServer(config, context = createContext()) {
  const app = createApp(context, config);
  const server = app.listen(config.port, config.host, (error) => {
    if (error) return;
    const url = `http://${config.host}:${server.address().port}`;
    console.log(`🚀 FLARE Backend v2.0.0 is running at ${url}`);
    console.log(`📊 Health check: ${url}/health`);
    console.log(`📝 API info: ${url}/api/info`);
    console.log(`🔄 FLARE endpoint: POST ${url}/process-flare`);
  });
  server.on('error', (error) => {
    console.error(`❌ Cannot listen on ${config.host}:${config.port}: ${error.message}`);
    process.exit(1);
  });
  // How long a client may take to send its request.
  server.headersTimeout = 15_000;
  server.requestTimeout = 30_000;

  const shutdown = createShutdown(app, server, { graceMs: config.shutdownGraceMs });
  let signalled = false;
  const stop = (signal) => {
    if (signalled) process.exit(1);
    signalled = true;
    console.log(`${signal} received, shutting down`);
    shutdown().then(() => {
      // Pending job cancellations may still be on their way; do not wait forever.
      setTimeout(() => process.exit(0), 3000).unref();
    });
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
  return { app, server, shutdown };
}
// END: startServer function
