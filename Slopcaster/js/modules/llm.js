/**
 * Slopcaster - LLM Module
 * Handles interactions with AI providers (Puter and the relay)
 */

// Initialize namespace
window.slopcaster = window.slopcaster || {};

// LLM API interaction functions
window.slopcaster.llm = {
    /**
     * Initialize LLM module
     */
    init() {
        // Any initialization needed for LLM APIs
    },
    
    /**
     * Populate relay models in the dropdowns
     */
    async populateRelayModels() {
        const state = window.slopcaster.state;
        const settingsPanel = window.slopcaster.settingsPanel;

        if (state.relayModelsPopulated) return;
        if (!window.flareRelay) {
            alert('The relay client (../shared/relay-client.js) could not be loaded.');
            return;
        }

        let ids;
        try {
            ids = (await window.flareRelay.listModels()).map(model => model.id);
            state.relayModelsPopulated = true;
        } catch (error) {
            console.error('Error fetching relay models:', error);
            ids = [...window.flareRelayModule.fallbackModelIds];
            alert(`Could not load the model list, offering the routing aliases only. ${window.slopcaster.ui.describeRelayError(error)}`);
        }

        settingsPanel.relayModelGroups.forEach(group => {
            group.replaceChildren(...ids.map(id => new Option(id, `relay:${id}`)));
        });

        if (state.currentApiProvider === 'relay' && ids.length) {
            settingsPanel.bot1Select.value = `relay:${ids[0]}`;
            settingsPanel.bot2Select.value = `relay:${ids[0]}`;
        }
    },

    /**
     * Send a prompt to a bot and get streaming response
     * @param {number} botNumber - Which bot to use (1 or 2)
     * @returns {string|null} - The complete response or null if error
     */
    async sendToBot(botNumber) {
        const state = window.slopcaster.state;
        const settingsPanel = window.slopcaster.settingsPanel;
        const conversationDisplay = window.slopcaster.conversationDisplay;
        const audio = window.slopcaster.audio;
        
        const model = botNumber === 1 ? settingsPanel.bot1Select.value : settingsPanel.bot2Select.value;
        const systemPrompt = botNumber === 1 ? settingsPanel.bot1SystemPrompt.value : settingsPanel.bot2SystemPrompt.value;
        const senderName = `Bot ${botNumber}`;
        let fullResponse = '';
        let thinkingMessageDiv = null; // Keep track of the thinking message element
        const finalMessageIndex = state.conversationHistory.length; // Index where the *final* message will be added
        
        try {
            console.log(`sendToBot called for ${senderName} with model ${model}. Expecting index ${finalMessageIndex}.`);
            
            // Show thinking state
            thinkingMessageDiv = conversationDisplay.appendMessage(senderName, "Thinking...", model, true);
            
            // Build message history for context
            const messages = [{ role: "system", content: systemPrompt }];
            // Include messages *before* the current thinking one
            state.conversationHistory.slice(0, finalMessageIndex).forEach(entry => {
                if (entry.isError) return;
                const role = entry.sender === 'User' ? 'user' : 'assistant';
                messages.push({ role: role, content: entry.message });
            });
            
            console.log(`Sending ${messages.length} messages to ${model} via ${state.currentApiProvider}`);
            
            const onText = (text) => {
                fullResponse += text;
                // Update the thinking message content in real-time
                conversationDisplay.updateMessageContent(thinkingMessageDiv, fullResponse, false, senderName);
            };
            let answeredBy = model;

            if (state.currentApiProvider === 'puter') {
                if (typeof puter === 'undefined') throw new Error("Puter library not loaded.");
                const responseStream = await puter.ai.chat(messages, { model: model, stream: true });
                for await (const part of responseStream) {
                    if (!state.isConversationActive) throw new Error("Conversation interrupted by user.");
                    if (part?.text) onText(part.text);
                }
            } else if (state.currentApiProvider === 'relay') {
                const controller = new AbortController();
                const result = await window.flareRelay.chatStream(
                    { model: model.replace(/^relay:/, ''), messages },
                    (delta) => {
                        if (!state.isConversationActive) controller.abort();
                        else onText(delta);
                    },
                    { signal: controller.signal }
                );
                fullResponse = result.content;
                answeredBy = `relay:${result.model}`;
            } else {
                throw new Error("Invalid API provider selected.");
            }
            console.log(`Stream finished for ${senderName}. Full response length: ${fullResponse.length}`);
            
            // --- Final Message Update & Audio Trigger ---
            // Replace the thinking message with the final content
            const finalMessageDiv = conversationDisplay.appendMessage(senderName, fullResponse, answeredBy); // Add final message
            if (thinkingMessageDiv && thinkingMessageDiv.parentNode) {
                thinkingMessageDiv.replaceWith(finalMessageDiv); // Replace placeholder
            } else {
                console.warn("Thinking message div not found for replacement.");
                // If thinking message wasn't found, the final message was already appended.
                // We still need to ensure the history index is correct.
                if (state.conversationHistory.length > finalMessageIndex && state.conversationHistory[finalMessageIndex].element === finalMessageDiv) {
                    console.log("Final message already appended, proceeding.");
                } else {
                    console.error("State mismatch after message generation.");
                    throw new Error("Failed to correctly place final message.");
                }
            }
            
            
            // --- JIT Audio Trigger ---
            // Trigger TTS generation *only* for the very first bot message (index 1) immediately.
            // Subsequent triggers happen during playback.
            if (finalMessageIndex === 1) { // Index 0 is User, Index 1 is first Bot response
                console.log(`First bot message (index ${finalMessageIndex}), queueing initial audio.`);
                audio.queueAudioGeneration(finalMessageIndex);
            }
            
            return fullResponse; // Return the complete text
            
        } catch (error) {
            console.error(`Error with ${senderName} (${model}):`, error);
            // Remove thinking message if it still exists
            if (thinkingMessageDiv && thinkingMessageDiv.parentNode === conversationDisplay.display) {
                thinkingMessageDiv.remove();
            }
            // Add error message to conversation display (but not to history for audio generation)
            conversationDisplay.appendMessage(senderName, `Error: ${window.slopcaster.ui.describeRelayError(error)}`, model, false, true);
            state.isConversationActive = false; // Stop the loop on error
            window.slopcaster.conversation.updateUIAfterConversationEnd();
            return null; // Indicate failure
        }
    }
};
