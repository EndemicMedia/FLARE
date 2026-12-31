// START: setupDraining function
/**
 * Once `app.locals.draining` is set, turn new requests away. Register first.
 */
import { sendError } from './sendError.js';
import { requestError } from '../services/requestError.js';

export function setupDraining(app) {
  app.use((req, res, next) => {
    if (!app.locals.draining) return next();
    res.set('Connection', 'close');
    sendError(res, requestError(503, 'shutting_down', 'The server is shutting down.'));
  });
}
// END: setupDraining function
