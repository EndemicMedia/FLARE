# CLAUDE.md

## What ships
- The product is a **static site on GitHub Pages**. The visual editor (`flare-visual-ui/`, served at `/app/`) runs FLARE in the browser and calls the relay directly; there is no deployed backend.
- The Node/Express server in `src/` is optional and local/dev only. Never make the deployed site depend on it.
- MVP scope is **flat FLARE commands only**. Recursive/nested commands are roadmap; do not present them as working.

## Deploy
- `.github/workflows/deploy.yml` runs tests on pull requests and deploys on push to `main`: core and backend tests, UI lint, unit and Playwright tests, UI build with `VITE_BASE_PATH=/FLARE/app/`, then assembles `_site/`. A new top-level page must be added to that assembly step.
- The UI test command CI runs is `npx vitest run` in `flare-visual-ui/`; run that, not watch mode.

## API keys
- Models come from the relay (`https://llm.endemicmedia.com`, public API only; client in `packages/core/src/relay/`). Never commit a key; there is no default key.
- Browser resolution order (`packages/core/src/relay/browserKey.ts`): URL hash `#api_key=...` → localStorage `flareRelayKey` (`rk_` only) → keyless. Keys stay in the browser only.
- Backend uses `RELAY_API_KEY` / `RELAY_BASE_URL` from `.env` (template `.env.example`).
- Backend CORS is configured in `src/server/setupCors.js`.
- Tests mock HTTP; never send real requests to the relay.

## Code structure
- `src/` uses one function per file, file name matching the function name. Keep it that way.
- ES modules throughout (`"type": "module"`).
