// START: processFlareCommand function
/**
 * Process single FLARE command — delegates to @flare/core isomorphic engine.
 */
import { executeFlareCommand, createContext } from '../../packages/core/dist/index.js';

export async function processFlareCommand(commandString, context = createContext()) {
  // The command holds the user's prompt, so only its size is logged.
  console.log(`🚀 Processing FLARE command (${commandString.length} characters)`);
  
  try {
    const execution = await executeFlareCommand(commandString, context);
    const { modelResponses } = execution;
    
    console.log('✅ FLARE command completed successfully');
    console.log(`   Models queried: ${modelResponses.map(r => r.model).join(', ')}`);
    console.log(`   Successful: ${modelResponses.filter(r => r.success).length}/${modelResponses.length}`);
    
    return execution;
  } catch (error) {
    console.error('❌ FLARE command failed:', error.message);
    throw error;
  }
}
// END: processFlareCommand function