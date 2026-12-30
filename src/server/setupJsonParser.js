// START: setupJsonParser function
/**
 * Setup JSON parsing middleware for Express app
 * Enables parsing of JSON request bodies up to `limit`
 */
import express from 'express';

export function setupJsonParser(app, limit) {
  app.use(express.json({ limit }));
}
// END: setupJsonParser function
