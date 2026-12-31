# Architecture

## Parts

| Path | Role |
|------|------|
| `packages/core/` | The engine: parser, model queries, post-processing, relay client. Isomorphic (browser and Node). |
| `flare-visual-ui/` | Visual editor, served at `/app/`. Runs the engine in the browser. |
| `Slopcaster/`, `simple-routing/`, `llm-comparison-tool/` | Plain HTML pages. They can import the relay client from `/shared/relay-client.js`, which the build bundles from core. |
| `src/` | Optional local Express API on the same engine. Not deployed. |
| `src/flare.js`, `src/flareMcp.js` | Command line and stdio MCP server on the same engine (`src/cli/`, `src/mcp/`, `src/tool/`). Run locally with `RELAY_API_KEY`. |

The deployed product is the static site. There is no FLARE backend in production.

## Command flow

parse (one flat command) → check the call budget → query the models → apply post-processing in order → result with status, diagnostics, trace and usage.

- A document's commands run in dependency order (`let:` / `{$name}`, `core/document.ts`), independent ones in parallel, under one call budget. The backend's `/process-text` uses it.
- `first:` adds a stage before the listed models (`core/escalate.ts`); `majority` ends the model stage early.
- A `vote`, `sum` or `exp` goes on without stragglers once most models have answered (see LANGUAGE.md).
- A failed model is skipped; if all fail, the first failure's `code` is reported.
- Several answers with no reducing operation are combined as with `comb`.
- Nested commands are rejected (roadmap).
- At most 20 calls per command, 4 in flight (see [LANGUAGE.md](LANGUAGE.md)).

## Model access

All calls go to the public API of `https://llm.endemicmedia.com`: chat completions, model lists, and media jobs (submit, poll, download or publish).

- Auth is an `Authorization: Bearer rk_...` header or nothing. Keys never appear in URLs.
- Browser: `#api_key=` → saved key → keyless. Keyless works only for an origin the relay operator has registered as a browser app, and such a project should be treated as public.
- Node: `RELAY_API_KEY`, required by the backend.
- Errors are `FlareApiError` with a `code`; branch on that, not on the message.
- Retried: network failures, rate limits, 502/504 (except upstream 4xx and auth failures). Starting a media job is retried only after a rate limit.
- The engine streams every chat call. The relay's gateway answers 502 when a request has sent nothing for about 30 s; a stream carries keep-alives. A stream that breaks (dropped connection, `upstream_5xx`, `timeout`, `node_busy`) is asked again, and only a complete answer is used. A stream silent for 180 s (300 s when asked again) is a `timeout`. When retries do not give a usable answer, the engine recovers (`packages/core/src/models/recover.ts`; see "Recovery" in LANGUAGE.md).

## Backend

`createApp(context, config)` builds the Express app around a `FlareContext`, so tests run it in process with a mock `HttpClient`. `startServer` listens (loopback by default, because every request spends the server's key) and handles SIGTERM/SIGINT.

- Shared per app (`createServices`): one relay client, whose model lists are cached for five minutes and fetched once for requests arriving together; a server-wide call limiter (64); the shutdown signal.
- Per request: an abort signal (caller gone, deadline or shutdown) that reaches every relay call and cancels media jobs; a limiter (4) nested in the server-wide one.
- Ceilings, all set by environment variables (see the README): body 100 KB, 20 commands per document, 20 calls per command, 60 per request. They are checked before the first relay call.
- `/process-text` plans all commands (`planDocument`), runs them with `executeFlareDocument` and replaces them by position.
- `describeError` is the single mapping from errors to status and JSON body.

## Tests

Core: `npm test` in `packages/core`. Backend: `npm test` and `npm run test:e2e`. UI: `npx vitest run` and `npm run test:e2e` in `flare-visual-ui/`. All mock the relay.
