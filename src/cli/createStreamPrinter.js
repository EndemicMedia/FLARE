// START: createStreamPrinter function
/**
 * A run listener that writes answers to `out` as they arrive. Parallel answers
 * are not interleaved: one is shown live, the others follow as blocks. A call
 * asked again keeps its first stream live; when another answer was used, it
 * follows as a block that says it replaces the one above.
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
    const call = live;
    out.write('\n');
    if (call.failed) {
      out.write(`--- ${call.label}: failed, the text above is not used\n`);
    } else if (call.replacement) {
      const { text, model } = call.replacement;
      out.write(`--- ${call.label}: asked again, this replaces the answer above (${model})\n${text}\n`);
    }
    live = undefined;
    if (waiting.length) show(waiting.shift());
  };
  /** `response` is the model's result, where the event has one. */
  const end = (key, response, unused = false) => {
    const call = calls.get(key);
    if (!call || call.ended) return;
    call.ended = true;
    // Without it, the stream that wrote last is the one that finished.
    const used = response ? response.response : call.streams.get(call.last).text;
    const model = response?.answeredBy ?? call.streams.get(call.last).model;
    if (unused || (response && !response.success)) call.failed = true;
    else if (used !== undefined && used.trim() !== call.text.trim()) call.replacement = { text: used, model };
    if (call === live) close();
  };

  return (event) => {
    const command = event.command ?? 0;
    if (event.type === 'delta') {
      // A vote asks another judge when one names no answer: each is a call of its own.
      const key = `${command}:${event.kind}:${event.index}${event.kind === 'operation' ? `:${event.model}` : ''}`;
      let call = calls.get(key);
      const fresh = !call;
      if (fresh) {
        const label = `${event.command === undefined ? '' : `command ${command + 1}, `}${event.kind} ${event.index + 1}`;
        call = { label, model: event.asked, stream: event.stream, streams: new Map(), text: '', ended: false };
        calls.set(key, call);
      }
      if (call.ended) return;
      const stream = call.streams.get(event.stream) ?? { model: event.asked, text: '' };
      stream.text += event.text;
      call.streams.set(event.stream, stream);
      call.last = event.stream;
      const first = call.stream === event.stream;
      if (first) call.text += event.text;
      if (fresh) {
        if (live) waiting.push(call);
        else show(call);
      } else if (first && call === live) out.write(event.text);
    } else if (event.type === 'model-end') {
      end(`${command}:model:${event.index}`, event.response);
    } else if (event.type === 'operation-end') {
      const asked = [...calls.keys()].filter((key) => key.startsWith(`${command}:operation:${event.index}:`));
      // Only the last one asked can have given the result.
      asked.forEach((key, i) => end(key, undefined, event.report.outcome === 'fallback' || i < asked.length - 1));
    } else if (event.type === 'escalation') {
      for (const key of [...calls.keys()]) {
        if (/:(first|check):/.test(key) && key.startsWith(`${command}:`)) end(key);
      }
    }
  };
}
// END: createStreamPrinter function
