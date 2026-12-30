# FLARE LLM Comparison Tool

Send one prompt to several models side by side through the relay at `llm.endemicmedia.com`, and compare response time, token usage and text statistics.

## Features

- Model cards for every model in `GET /v1/models`; click a card to enable or disable it
- Temperature and max tokens controls
- Matrix mode (click a model name): one model across five temperatures and four max-token limits
- Per response: duration, characters, words, token usage and the model that answered
- System context presets (`system.json`), prompt history, copy and fullscreen, dark mode

Reasoning models spend max tokens on thinking first; if an answer comes back empty, raise max tokens.

## API key

No key is bundled.

- On a site registered with the relay as a browser app, the page works without a key.
- Otherwise use your own relay key (`rk_...`): the **Key** button, or open the page with `#api_key=rk_...`. It is stored only in this browser.

## Running locally

The page imports `../shared/relay-client.js`, so it must be served over HTTP with that bundle next to it (the deploy workflow provides it). From the repository root:

```bash
(cd packages/core && npm ci && npm run build)
mkdir -p shared && cp packages/core/dist/relay-client.js shared/
npx http-server .
```

Then open `/llm-comparison-tool/`. Keyless requests are only accepted from registered origins, so use a key locally.

## Other pages

- `tts-player.html` reads a sample conversation aloud using relay audio jobs (Kokoro). A line can take from half a minute to several minutes.
- `dashboard.thml` is an old, unmaintained file that still targets the previous provider and is not a working page.
