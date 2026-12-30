// START: processFlareResponse function
/**
 * Process text containing embedded FLARE commands.
 * Delegates to @flare/core for parsing, execution, and text replacement.
 */
import {
  extractAndParseFlareCommands,
  replaceFlareCommandsInText,
  executeFlareCommand,
  createContext,
} from '../../packages/core/dist/index.js';

export async function processFlareResponse(responseText, context = createContext()) {
  console.log('🔍 Processing text with embedded FLARE commands...');

  if (!responseText || typeof responseText !== 'string') {
    throw new Error('Invalid response text provided');
  }

  const flareCommands = extractAndParseFlareCommands(responseText);

  if (flareCommands.length === 0) {
    console.log('ℹ️ No FLARE commands found in text');
    return responseText;
  }

  console.log(`📋 Found ${flareCommands.length} FLARE command(s) in text`);

  // Indexed by position among all commands: unparsable ones stay in the text.
  const commandResults = [];
  for (const { _originalText, _index } of flareCommands) {
    try {
      const { result } = await executeFlareCommand(_originalText, context);
      commandResults[_index] = result;
      console.log(`✅ Embedded command ${_index + 1} completed`);
    } catch (error) {
      console.error(`❌ Embedded command ${_index + 1} failed:`, error.message);
      commandResults[_index] = `[Error processing FLARE command: ${error.message}]`;
    }
  }

  return replaceFlareCommandsInText(responseText, commandResults);
}
// END: processFlareResponse function
