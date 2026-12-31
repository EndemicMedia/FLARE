// START: main server
/**
 * FLARE Backend Server - Main Entry Point (optional, local development only)
 * Express server with FLARE command processing capabilities
 */
import { assertRelayKey } from './server/assertRelayKey.js';
import { createServerConfig } from './server/createServerConfig.js';
import { startServer } from './server/startServer.js';

try {
  assertRelayKey();
  startServer(createServerConfig());
} catch (error) {
  console.error(`❌ ${error.message}`);
  process.exit(1);
}
// END: main server
