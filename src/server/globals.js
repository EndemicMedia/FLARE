// START: server configuration
/**
 * Server configuration and constants. These are the defaults; server.js applies
 * the environment on top with createServerConfig.
 * Relay credentials are read by @flare/core from RELAY_API_KEY / RELAY_BASE_URL.
 */
import path from 'path';
import { fileURLToPath } from 'url';
import { runDefaults } from '../../packages/core/dist/index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const serverConfig = {
  port: process.env.PORT || 8080,
  // Loopback only by default: every request spends the server's relay key.
  host: process.env.HOST || '127.0.0.1',
  bodyLimit: '100kb',
  maxImageCount: 4,
  /** Commands one /process-text document may hold. */
  maxCommandsPerDocument: 20,
  /** Model calls one command may make. */
  maxCallsPerCommand: runDefaults.maxCalls,
  /** Model calls one request may make, all commands of a document together. */
  maxCallsPerRequest: 60,
  /** Model calls in flight for one request. */
  concurrency: runDefaults.concurrency,
  /** Model calls in flight for the whole server. */
  maxRelayConcurrency: 64,
  /** Deadline of /process-flare and /process-text. */
  requestTimeoutMs: 20 * 60_000,
  /** Deadline of /generate-image. */
  imageTimeoutMs: 15 * 60_000,
  /** How long in-flight requests may finish after SIGTERM before they are aborted. */
  shutdownGraceMs: 10_000,
  paths: {
    static: path.join(__dirname, '../../llm-comparison-tool')
  }
};

export const httpStatus = {
  OK: 200,
  BAD_REQUEST: 400,
  NOT_FOUND: 404,
  PAYLOAD_TOO_LARGE: 413,
  TOO_MANY_REQUESTS: 429,
  INTERNAL_ERROR: 500,
  BAD_GATEWAY: 502,
  SERVICE_UNAVAILABLE: 503,
  GATEWAY_TIMEOUT: 504
};
// END: server configuration
