# FLARE Visual Workflow Builder

Visual node-based interface for FLARE (Fractal Language for Autonomous Recursive Expansion).

Live at https://endemicmedia.github.io/FLARE/app/

FLARE commands are executed **entirely in the browser**: the app parses the command, queries models in parallel through the relay at `https://llm.endemicmedia.com`, and applies post-processing. No backend server is required.

## Tech Stack

- React 19 + TypeScript
- Vite (build tool)
- Tailwind CSS (styling)
- ReactFlow (node-based UI)
- Zustand (state management)
- Vitest + Testing Library (unit tests), Playwright (e2e)

## Installation

```bash
npm install
```

## Development

```bash
npm run dev
```

Runs the development server on http://localhost:5173

## Testing

```bash
npx vitest run        # Run unit tests once (what CI runs)
npm test              # Vitest in watch mode
npm run test:e2e      # Playwright end-to-end tests
```

## Build

```bash
npm run build
```

Type-checks and creates an optimized production build in the `dist` folder.

For deployment under a subpath (e.g. GitHub Pages), set `VITE_BASE_PATH`:

```bash
VITE_BASE_PATH=/FLARE/app/ npm run build
```

The Pages deploy workflow (`.github/workflows/deploy.yml` at the repo root) uses exactly this.

## Preview

```bash
npm run preview
```

Preview the production build locally.

## Execution Engine

`src/engine/` wraps `@flare/core` (`packages/core`), which holds the parser, the relay client and post-processing. See `../docs/ARCHITECTURE.md`.

## API key

No key is needed on the registered production origin. Otherwise, paste a relay key (`rk_...`) in Settings, or open the app with `#api_key=YOUR_KEY` appended; the key is saved in the browser and removed from the address.

Resolution order: URL hash → localStorage (`flareRelayKey`) → no key. Set `VITE_RELAY_BASE_URL` to use a different relay address.
