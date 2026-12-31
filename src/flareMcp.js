#!/usr/bin/env node
// START: FLARE MCP server entry (stdio)
/**
 * One JSON-RPC message per line on standard input and output. Standard output
 * carries the protocol only.
 */
import { createInterface } from 'node:readline';
import { createToolContext } from './tool/createToolContext.js';
import { createMcpHandler } from './mcp/createMcpHandler.js';

try {
  const handler = createMcpHandler({
    context: createToolContext(),
    send: (message) => process.stdout.write(`${JSON.stringify(message)}\n`)
  });
  const lines = createInterface({ input: process.stdin });
  lines.on('line', (line) => {
    if (line.trim()) handler.handle(line).catch((error) => console.error(`flare-mcp: ${error.message}`));
  });
  lines.on('close', () => handler.close());
} catch (error) {
  console.error(`flare-mcp: ${error.message}`);
  process.exitCode = 1;
}
// END: FLARE MCP server entry (stdio)
