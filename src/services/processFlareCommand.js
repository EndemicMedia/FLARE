// START: processFlareCommand function
/**
 * Process single FLARE command — delegates to @flare/core isomorphic engine.
 * Takes the command text or a spec.
 */
import { executeFlareCommand, createContext } from '../../packages/core/dist/index.js';

export async function processFlareCommand(command, context = createContext()) {
  // The command holds the user's prompt, so only its size is logged.
  const size = typeof command === 'string' ? command.length : command.prompt?.length;
  console.log(`🚀 Processing FLARE command (${size} characters)`);

  try {
    const execution = await executeFlareCommand(command, context);
    const { modelResponses } = execution;
    const successful = modelResponses.filter((r) => r.success).length;
    console.log(`✅ FLARE command completed (${successful}/${modelResponses.length} models, ${execution.status})`);
    return execution;
  } catch (error) {
    console.error('❌ FLARE command failed:', error.message);
    throw error;
  }
}
// END: processFlareCommand function
