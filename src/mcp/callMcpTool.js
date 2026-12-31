// START: callMcpTool function
/**
 * One `tools/call`. Returns the MCP tool result; a failure is a result with
 * `isError`, so that the calling model can read it.
 */
import { createRelayClient, toFlareSpec } from '../../packages/core/dist/index.js';
import { readFlareText } from '../tool/readFlareText.js';
import { runFlare } from '../tool/runFlare.js';
import { readVariables } from '../services/readVariables.js';
import { mcpTools } from './mcpTools.js';
import { panelSpec } from './panelSpec.js';

export async function callMcpTool(name, args = {}, context, { onEvent } = {}) {
  const reply = (body, extra) => ({ content: [{ type: 'text', text: body }], ...extra });
  try {
    const tool = mcpTools.find((entry) => entry.name === name);
    const unknown = Object.keys(args).find((key) => !Object.hasOwn(tool.inputSchema.properties, key));
    if (unknown) throw new Error(`Unknown argument of ${name}: ${unknown}`);

    if (name === 'flare_models') {
      const { provider, httpClient, signal } = context;
      const models = await createRelayClient({ provider, httpClient }).listModels({ signal });
      return reply(models.map((model) => model.id).join('\n'));
    }

    let input;
    if (name === 'flare_panel') input = { spec: toFlareSpec(panelSpec(args)) };
    else if (typeof args.command === 'string') input = readFlareText(args.command);
    else throw new Error('command must be a string');

    const variables = readVariables(args.variables);
    const { text, ok, status, warnings, usage } = await runFlare(input, context, { variables, onEvent });
    const notes = warnings.length ? `\n\n---\nWarnings:\n${warnings.map((w) => `- ${w}`).join('\n')}` : '';
    return reply(`${text}${notes}`, {
      structuredContent: { result: text, status, warnings, usage },
      ...(!ok && { isError: true })
    });
  } catch (error) {
    return reply(error.message, { isError: true });
  }
}
// END: callMcpTool function
