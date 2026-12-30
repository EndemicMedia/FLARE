# Simple 1-to-1 LLM Routing

A lightweight browser tool for two-bot AI conversations with a 1-to-1 routing model — each user message routes through a single request/response cycle rather than the media-player approach of Slopcaster.

## Purpose

This tool differs from the LLM comparison tool and Slopcaster in scope:

| Tool | Purpose |
|---|---|
| **llm-comparison-tool** | Send one prompt to N models simultaneously and compare responses side-by-side |
| **Slopcaster** | Autonomous multi-turn bot conversation with TTS audio playback |
| **simple-routing** | Lightweight two-bot conversation loop, no audio, simpler UI |

Use **simple-routing** when you want a stripped-down bot-vs-bot conversation without the audio/playback overhead of Slopcaster.

## Usage

The page imports `../shared/relay-client.js`, so it must be served over HTTP with that bundle next to it (the deploy workflow provides it). Locally, from the repository root:

```bash
(cd packages/core && npm ci && npm run build)
mkdir -p shared && cp packages/core/dist/relay-client.js shared/
npx http-server .
```

1. Optionally open **Settings** to change system prompts and pick a model.
2. Type a topic or opening question.
3. Click **Start Conversation**.
4. Use **Interrupt** to inject a user message, **Clear** to reset, or **Save** to export.

## LLM Providers

| Provider | Default | Requires account |
|---|---|---|
| Relay (`llm.endemicmedia.com`) | Yes | Keyless where the site is registered, otherwise a relay key |
| Puter | No | Yes (free) |

Relay models come from `GET /v1/models`; chat is streamed from `POST /v1/chat/completions`. To use your own key, open the page with `#api_key=rk_...`; it is saved in this browser only.

## File Structure

```
simple-routing/
└── index.html    Single-file app (HTML + inline JS + Tailwind CSS)
```

## Local Setup

See Usage above.
