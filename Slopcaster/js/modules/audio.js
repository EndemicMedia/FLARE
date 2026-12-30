/**
 * Slopcaster - Audio Module
 * Handles TTS generation and audio playback
 */

// Initialize namespace
window.slopcaster = window.slopcaster || {};

// Audio generation and playback functions
window.slopcaster.audio = {
    // DOM elements - will be set during initialization
    loadingIndicator: null,

    // Aborting cancels the running TTS job; replaced on reset.
    controller: new AbortController(),
    // Line the user asked to play while its audio was still being generated.
    pendingPlayIndex: null,

    reset() {
        this.controller.abort();
        this.controller = new AbortController();
        this.pendingPlayIndex = null;
    },

    /**
     * Speak one text through a relay audio job (Aura, English only).
     * @returns {Promise<Blob>}
     */
    async generateSpeech(text, voice, signal) {
        const relay = window.flareRelay;
        if (!relay) throw new Error('The relay client could not be loaded.');
        const handle = await relay.startJob('audio', { model: 'workers-ai/@cf/deepgram/aura-2-en', prompt: text, voice }, { signal });
        const job = await relay.waitForJob(handle, { signal });
        const artifact = job.artifacts?.[0];
        if (!artifact) throw new Error('The audio job returned no file.');
        return relay.fetchArtifact(artifact.id, { signal });
    },
    
    /**
     * Initialize audio module
     */
    init() {
        this.loadingIndicator = document.getElementById('loadingIndicator');
    },
    
    /**
     * Get appropriate voice for a speaker
     * @param {string} speaker - The speaker identifier
     * @returns {string} Voice ID to use
     */
    getVoiceForSpeaker(speaker) {
        const userVoiceSelect = document.getElementById('userVoiceSelect');
        const bot1VoiceSelect = document.getElementById('bot1VoiceSelect');
        const bot2VoiceSelect = document.getElementById('bot2VoiceSelect');
        
        if (speaker.toLowerCase().includes('user')) return userVoiceSelect.value;
        if (speaker.toLowerCase().includes('bot 1')) return bot1VoiceSelect.value;
        if (speaker.toLowerCase().includes('bot 2')) return bot2VoiceSelect.value;
        return 'thalia'; // Fallback
    },
    
    /**
     * Queue audio generation for a message
     * @param {number} index - Index of message in conversation history
     */
    queueAudioGeneration(index) {
        const state = window.slopcaster.state;
        const ui = window.slopcaster.ui;
        const conversationDisplay = window.slopcaster.conversationDisplay;
        
        if (index < 0 || index >= state.conversationHistory.length) return;
        const entry = state.conversationHistory[index];
        
        // Only queue for bots, and if not already generated or generating/loading
        if (entry.sender !== 'User' && !entry.isError && !entry.audioUrl && !entry.isGenerating && !entry.isLoading) {
            console.log(`Queueing audio generation for index ${index}: "${entry.message.substring(0,30)}..."`);
            entry.isGenerating = true; // Mark as actively being processed
            entry.isLoading = true; // Mark as loading (used by playLine)
            conversationDisplay.updateAudioStatus(index);
            state.audioGenerationQueue.push(index);
            this.processAudioQueue(); // Start processing if not already running
        }
    },
    
    /**
     * Process the audio generation queue
     */
    async processAudioQueue() {
        const state = window.slopcaster.state;
        const ui = window.slopcaster.ui;
        const conversationDisplay = window.slopcaster.conversationDisplay;
        
        if (state.isProcessingQueue || state.audioGenerationQueue.length === 0) {
            return;
        }
        
        state.isProcessingQueue = true;
        const { signal } = this.controller;
        ui.showLoadingIndicator(); // Show global indicator while processing queue
        
        while (state.audioGenerationQueue.length > 0) {
            const index = state.audioGenerationQueue.shift(); // Get next index
            const entry = state.conversationHistory[index];
            
            // Double check entry validity and status before fetching
            if (!entry || entry.audioUrl || entry.sender === 'User') {
                console.log(`Skipping fetch for index ${index} in queue processor.`);
                if(entry) {
                    entry.isLoading = false; // Ensure loading is false if skipped
                    entry.isGenerating = false;
                    conversationDisplay.updateAudioStatus(index);
                }
                continue;
            }
            
            console.log(`Processing audio fetch for index ${index}`);
            const voice = this.getVoiceForSpeaker(entry.sender);
            
            let blob = null;
            let failure = null;
            try {
                blob = await this.generateSpeech(entry.message, voice, signal);
            } catch (error) {
                failure = error;
            }
            // Cleared meanwhile: the queue and history belong to a new conversation.
            if (signal.aborted) return;

            // A settings redraw replaces the entry objects while we wait.
            const current = state.conversationHistory[index];
            if (failure) {
                console.error(`Error generating audio for index ${index}:`, failure);
                current.error = ui.describeRelayError(failure);
            } else {
                current.audioUrl = URL.createObjectURL(blob);
                current.error = null;
            }
            current.isLoading = false;
            current.isGenerating = false;
            conversationDisplay.updateAudioStatus(index);

            if (this.pendingPlayIndex === index && state.currentPlaybackIndex === index && !state.isConversationActive) {
                this.pendingPlayIndex = null;
                if (current.audioUrl) this.playLine(index);
            }
        }
        
        state.isProcessingQueue = false;
        ui.hideLoadingIndicator(); // Hide global indicator when queue is empty
        console.log("Audio generation queue processed.");
    },
    
    /**
     * Play audio for a conversation line
     * @param {number} index - Index of the line to play
     */
    async playLine(index) {
        const state = window.slopcaster.state;
        const playerControls = window.slopcaster.playerControls;
        const conversationDisplay = window.slopcaster.conversationDisplay;
        
        if (state.isConversationActive) {
            console.log("Cannot play audio while conversation is generating.");
            return;
        }
        
        if (index < 0 || index >= state.conversationHistory.length) {
            console.warn(`playLine called with invalid index: ${index}`);
            return;
        }
        
        // Stop current audio if playing
        if (state.currentAudio) {
            state.currentAudio.pause();
            state.currentAudio.removeEventListener('ended', this.handleAudioEnd); // Clean up listener
            state.currentAudio = null; // Important to nullify
            console.log("Stopped previous audio.");
        }
        
        state.currentPlaybackIndex = index;
        playerControls.updatePlaybackControls();
        playerControls.highlightCurrentLine();
        
        const entry = state.conversationHistory[index];
        this.pendingPlayIndex = null;
        if (entry.isError) return;
        
        // --- Handle User Messages ---
        if (entry.sender === 'User') {
            console.log(`Skipping audio playback for User message at index ${index}.`);
            // If was playing, stop playback state and update controls
            if (state.isPlaying) {
                state.isPlaying = false;
                playerControls.updatePlaybackControls();
            }
            return;
        }
        
        // --- Handle Audio Generation & Errors ---
        if (!entry.audioUrl) {
            if (entry.error) {
                console.error(`Cannot play line ${index + 1}, audio generation failed previously: ${entry.error}`);
                state.isPlaying = false; // Stop playback attempt
                playerControls.updatePlaybackControls();
                return;
            }
            
            // If audio not ready and no error, trigger generation if not already happening
            if (!entry.isLoading && !entry.isGenerating) {
                console.log(`Audio for line ${index + 1} not generated, queueing now.`);
                this.queueAudioGeneration(index);
            } else {
                console.log(`Audio for line ${index + 1} is currently loading/generating.`);
            }
            
            // Speech takes a while: play automatically once it is ready.
            this.pendingPlayIndex = index;
            state.isPlaying = false; // Ensure state is paused
            playerControls.updatePlaybackControls();
            conversationDisplay.updateAudioStatus(index); // Ensure status shows loading/queued
            
            // Maybe flash the loading indicator briefly
            window.slopcaster.ui.showLoadingIndicator(`Waiting for audio ${index + 1}...`);
            setTimeout(window.slopcaster.ui.hideLoadingIndicator, 1500);
            return; // Exit play function for now
        }
        
        // --- Play Audio ---
        console.log(`Playing audio for index ${index}`);
        state.currentAudio = new Audio(entry.audioUrl);
        
        // Bind handleAudioEnd to this module to maintain context
        this.handleAudioEnd = this.handleAudioEnd.bind(this);
        state.currentAudio.addEventListener('ended', this.handleAudioEnd);
        
        state.currentAudio.addEventListener('error', (e) => {
            console.error(`Audio playback error for index ${index}:`, e);
            state.isPlaying = false;
            playerControls.updatePlaybackControls();
        });
        
        
        try {
            await state.currentAudio.play();
            state.isPlaying = true;
            playerControls.updatePlaybackControls(); // Update controls *after* successful play start
            
            // Generate the next lines ahead of playback: a job takes a while.
            for (const nextIndex of [index + 1, index + 2]) {
                if (nextIndex < state.conversationHistory.length) this.queueAudioGeneration(nextIndex);
            }
            
        } catch (error) {
            console.error('Error starting audio playback:', error);
            state.isPlaying = false;
            playerControls.updatePlaybackControls();
            state.currentAudio = null; // Clean up failed audio object
        }
    },
    
    /**
     * Handle audio end event
     */
    handleAudioEnd() {
        const state = window.slopcaster.state;
        const playerControls = window.slopcaster.playerControls;
        
        console.log(`Audio ended for index ${state.currentPlaybackIndex}`);
        state.currentAudio = null; // Clear finished audio object
        
        // Automatically play next line ONLY if isPlaying is still true
        if (state.isPlaying) {
            playerControls.playNext();
        } else {
            // If paused manually just before ending, ensure UI reflects paused state
            playerControls.updatePlaybackControls();
            playerControls.highlightCurrentLine(); // Keep highlight on the finished line if paused
        }
    }
};
