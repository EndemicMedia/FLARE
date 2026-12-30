# Slopcaster – AI Conversation Player

Slopcaster is a browser-based tool that lets two AI bots hold an autonomous conversation on any topic you give them. It includes text-to-speech (TTS) playback so you can listen back to the generated dialogue.

## Features

- Two-bot conversation loop with configurable system prompts
- TTS audio generation and a media-player-style playback UI (play, pause, prev, next)
- Provider choice: the **relay** at `llm.endemicmedia.com` (default) or **Puter** (requires Puter sign-in)
- Dark / light mode toggle
- Export conversation as Markdown or JSON
- Markdown rendering for bot responses

## Usage

The page imports `../shared/relay-client.js`, so it must be served over HTTP with that bundle next to it (the deploy workflow provides it). Locally, from the repository root:

```bash
(cd packages/core && npm ci && npm run build)
mkdir -p shared && cp packages/core/dist/relay-client.js shared/
npx http-server .
```

1. Optionally open **Settings** to adjust system prompts, choose a model, or switch the LLM provider.
2. Type a topic or opening question in the text area.
3. Click **Start Conversation**. The two bots will take turns responding.
4. Use the **Play** button to listen to the conversation with TTS audio.
5. Click **Interrupt** to inject a new user message mid-conversation.
6. Use **Copy** or **Save** to export the transcript.

## LLM Providers

| Provider | Default | Requires account |
|---|---|---|
| Relay (`llm.endemicmedia.com`) | Yes | Keyless where the site is registered, otherwise a relay key |
| Puter | No | Yes (free) |

Relay models come from `GET /v1/models`. To use your own key, open the page with `#api_key=rk_...`; it is saved in this browser only.

Text-to-speech runs as relay audio jobs (Aura 2 on Workers AI, English only), one per bot line, generated ahead of playback. A line takes a few seconds; the relay's daily Workers AI allowance is small and shared.

`code.html` is the same page as `index.html`, kept for old links.

## File Structure

```
Slopcaster/
├── index.html          Main entry point
├── css/styles.css      Custom styles
└── js/
    ├── main.js         Initialization entry point
    ├── modules/        Core logic (state, LLM, audio, settings, etc.)
    └── components/     UI components (settings panel, conversation display, etc.)
```

## Local Setup

See Usage above.

For Puter models, the Puter JS SDK is loaded from CDN (`https://js.puter.com/v2/`). If Puter is unavailable, the relay remains usable.
