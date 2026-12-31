// START: createEventStream function
/**
 * Answer as server-sent events: `send(name, data)` writes one, `end` closes.
 */
export function createEventStream(res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
    'X-Accel-Buffering': 'no'
  });
  res.flushHeaders();
  return {
    send(name, data) {
      if (!res.destroyed && !res.writableEnded) res.write(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`);
    },
    end: () => res.end()
  };
}
// END: createEventStream function
