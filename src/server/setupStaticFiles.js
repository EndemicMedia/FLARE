// START: setupStaticFiles function
/**
 * Setup static file serving middleware
 * Serves files from specified static directory
 */
import express from 'express';
import { fileURLToPath } from 'node:url';

const relayClient = fileURLToPath(new URL('../../packages/core/dist/relay-client.js', import.meta.url));

export function setupStaticFiles(app, staticPath) {
  // The pages import the relay client from where the deployed site has it.
  app.get('/shared/relay-client.js', (req, res) => res.sendFile(relayClient));
  // Serve static files from llm-comparison-tool directory
  app.use('/llm-tool', express.static(staticPath));
  app.use(express.static(staticPath));
}
// END: setupStaticFiles function