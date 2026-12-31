// START: createStreamPrinter function
/**
 * A run listener that writes answers to `out` as they arrive. Parallel answers
 * are not interleaved: one is shown live, the others follow as blocks. A call
 * asked again keeps its first stream; the result has the answer that was used.
 */
export function createStreamPrinter(out) {
  const calls = new Map();
  const waiting = [];
  let live;

  const header = ({ label, model }) => out.write(`--- ${label} (${model})\n`);
  const show = (call) => {
    live = call;
    header(call);
    out.write(call.text);
    if (call.ended) close();
  };
  const close = () => {
    out.write('\n');
    live = undefined;
    if (waiting.length) show(waiting.shift());
  };
  const end = (key) => {
    const call = calls.get(key);
    if (!call || call.ended) return;
    call.ended = true;
    if (call === live) close();
  };

  return (event) => {
    const command = event.command ?? 0;
    if (event.type === 'delta') {
      const key = `${command}:${event.kind}:${event.index}`;
      let call = calls.get(key);
      if (!call) {
        const label = `${event.command === undefined ? '' : `command ${command + 1}, `}${event.kind} ${event.index + 1}`;
        call = { label, model: event.asked, stream: event.stream, text: '', ended: false };
        calls.set(key, call);
        if (live) waiting.push(call);
        else show(call);
      }
      if (call.stream !== event.stream || call.ended) return;
      call.text += event.text;
      if (call === live) out.write(event.text);
    } else if (event.type === 'model-end' || event.type === 'operation-end') {
      end(`${command}:${event.type === 'model-end' ? 'model' : 'operation'}:${event.index}`);
    } else if (event.type === 'escalation') {
      for (const key of [...calls.keys()]) {
        if (/:(first|check):/.test(key) && key.startsWith(`${command}:`)) end(key);
      }
    }
  };
}
// END: createStreamPrinter function
