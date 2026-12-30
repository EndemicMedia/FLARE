# Architecture

## Parts

| Path | Role |
|------|------|
| `packages/core/` | The engine: parser, model queries, post-processing, relay client. Isomorphic (browser and Node). |
| `flare-visual-ui/` | Visual editor, served at `/app/`. Runs the engine in the browser. |
| `Slopcaster/`, `simple-routing/`, `llm-comparison-tool/` | Plain HTML pages. They can import the relay client from `/shared/relay-client.js`, which the build bundles from core. |
| `src/` | Optional local Express API on the same engine. Not deployed. |

The deployed product is the static site. There is no FLARE backend in production.

## Command flow

parse (one flat command) → query the models in parallel → apply post-processing in order → result.

- A failed model is skipped; if all fail, the first failure's `code` is reported.
- Several answers with no reducing operation are combined as with `comb`.
- Nested commands are rejected (roadmap).

## Model access

All calls go to the public API of `https://llm.endemicmedia.com`: chat completions, model lists, and media jobs (submit, poll, download or publish).

- Auth is an `Authorization: Bearer rk_...` header or nothing. Keys never appear in URLs.
- Browser: `#api_key=` → saved key → keyless. Keyless works only for an origin the relay operator has registered as a browser app, and such a project should be treated as public.
- Node: `RELAY_API_KEY`, required by the backend.
- Errors are `FlareApiError` with a `code`; branch on that, not on the message.
- Retried: network failures, rate limits, 502/504 (except upstream 4xx and auth failures). Starting a media job is retried only after a rate limit.

## Backend

`createApp(context)` builds the Express app around a `FlareContext`, so tests run it in process with a mock `HttpClient`. It listens on loopback by default because every request spends the server's key.

## Tests

Core: `npm test` in `packages/core`. Backend: `npm test` and `npm run test:e2e`. UI: `npx vitest run` and `npm run test:e2e` in `flare-visual-ui/`. All mock the relay.
