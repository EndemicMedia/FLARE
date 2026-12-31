// START: healthRoute function
/**
 * GET /health. Never calls the relay.
 */
import { httpStatus } from '../globals.js';

export function healthRoute(context) {
  return (req, res) => {
    res.status(httpStatus.OK).json({
      status: 'healthy',
      timestamp: new Date().toISOString(),
      version: '2.0.0',
      relayKeyConfigured: Boolean(context.provider.authHeaders().Authorization)
    });
  };
}
// END: healthRoute function
