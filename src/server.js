// START: main server
/**
 * FLARE Backend Server - Main Entry Point (optional, local development only)
 * Express server with FLARE command processing capabilities
 */
import { createApp } from './server/createApp.js';
import { assertRelayKey } from './server/assertRelayKey.js';
import { serverConfig } from './server/globals.js';

try {
  assertRelayKey();
} catch (error) {
  console.error(`❌ ${error.message}`);
  process.exit(1);
}

const { port, host } = serverConfig;

createApp().listen(port, host, () => {
  console.log(`🚀 FLARE Backend v2.0.0 is running at http://${host}:${port}`);
  console.log(`📊 Health check: http://${host}:${port}/health`);
  console.log(`📝 API info: http://${host}:${port}/api/info`);
  console.log(`🔄 FLARE endpoint: POST http://${host}:${port}/process-flare`);
});
// END: main server
