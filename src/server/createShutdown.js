// START: createShutdown function
/**
 * A function that closes the server: no new requests, in-flight ones get
 * `graceMs` to finish and are then aborted (their relay calls with them).
 * Resolves when every connection is closed.
 */
export function createShutdown(app, server, { graceMs }) {
  let closing;
  return () => {
    closing ??= new Promise((resolve) => {
      app.locals.draining = true;
      let cut;
      const abort = setTimeout(() => {
        const reason = new DOMException('The server is shutting down', 'ShutdownError');
        app.locals.services.shutdown.abort(reason);
        // Time to send the refusals before the sockets are cut.
        cut = setTimeout(() => server.closeAllConnections(), 1000);
      }, graceMs);
      // A kept-alive connection turns idle only after its response.
      const sweep = setInterval(() => server.closeIdleConnections(), 50);
      server.close(() => {
        clearTimeout(abort);
        clearTimeout(cut);
        clearInterval(sweep);
        resolve();
      });
    });
    return closing;
  };
}
// END: createShutdown function
