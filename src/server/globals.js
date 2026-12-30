// START: server configuration
/**
 * Server configuration and constants.
 * Relay credentials are read by @flare/core from RELAY_API_KEY / RELAY_BASE_URL.
 */
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const serverConfig = {
  port: process.env.PORT || 8080,
  // Loopback only by default: every request spends the server's relay key.
  host: process.env.HOST || '127.0.0.1',
  bodyLimit: '100kb',
  maxImageCount: 4,
  paths: {
    static: path.join(__dirname, '../../llm-comparison-tool')
  }
};

export const httpStatus = {
  OK: 200,
  BAD_REQUEST: 400,
  NOT_FOUND: 404,
  TOO_MANY_REQUESTS: 429,
  INTERNAL_ERROR: 500,
  BAD_GATEWAY: 502
};
// END: server configuration
