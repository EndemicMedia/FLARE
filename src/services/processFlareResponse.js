// START: processFlareResponse function
/**
 * Process text containing embedded FLARE commands.
 * Delegates to @flare/core for parsing, execution, and text replacement.
 * Pass `report` to collect one entry per command found, in text order.
 * Rejects when the context's signal is aborted.
 */
import {
  extractFlareCommands,
  parseFlareCommand,
  validateParsedCommand,
  replaceFlareCommandsInText,
  executeFlareCommand,
  createContext,
} from '../../packages/core/dist/index.js';

export async function processFlareResponse(responseText, context = createContext(), report) {
  console.log('🔍 Processing text with embedded FLARE commands...');

  if (!responseText || typeof responseText !== 'string') {
    throw new Error('Invalid response text provided');
  }

  const flareCommands = extractFlareCommands(responseText);

  if (flareCommands.length === 0) {
    console.log('ℹ️ No FLARE commands found in text');
    return responseText;
  }

  console.log(`📋 Found ${flareCommands.length} FLARE command(s) in text`);

  // Indexed by position among all commands: unparsable ones stay in the text.
  const commandResults = [];
  for (const [index, command] of flareCommands.entries()) {
    context.signal?.throwIfAborted();

    try {
      validateParsedCommand(parseFlareCommand(command));
    } catch (error) {
      console.error(`❌ Embedded command ${index + 1} is invalid:`, error.message);
      report?.push({ command, success: false, error: error.message, cause: error });
      continue;
    }

    try {
      const { result, modelResponses, operations } = await executeFlareCommand(command, context);
      commandResults[index] = result;
      report?.push({ command, success: true, modelResponses, operations });
      console.log(`✅ Embedded command ${index + 1} completed`);
    } catch (error) {
      context.signal?.throwIfAborted();
      console.error(`❌ Embedded command ${index + 1} failed:`, error.message);
      commandResults[index] = `[Error processing FLARE command: ${error.message}]`;
      report?.push({
        command,
        success: false,
        error: error.message,
        ...(error.name === 'FlareApiError' && { code: error.code, status: error.status }),
        cause: error
      });
    }
  }

  return replaceFlareCommandsInText(responseText, commandResults);
}
// END: processFlareResponse function
