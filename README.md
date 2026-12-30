# FLARE: Fractal Language for Autonomous Recursive Expansion

The FLARE language provides a powerful framework for recursive AI prompting. The ability to specify models, control response variability, and apply advanced post-processing functions enables developers to extract the most value from their AI tools. By leveraging multiple models, they can ensure diverse and accurate responses, similar to the "wisdom of the (llm) crowd" while post-processing functions like summarizing, combining, or contrasting these responses allow for nuanced and comprehensive outputs. This flexibility makes FLARE a versatile and valuable language for AI tool development.

> **MVP scope:** the current release executes *flat* FLARE commands (one command at a time, multiple models, post-processing). Recursive / nested FLARE commands are on the roadmap.

## 🌐 Try it live

FLARE ships as a static site on GitHub Pages — no installation or server required:

| Page | URL |
|------|-----|
| 🏠 Landing page | https://endemicmedia.github.io/FLARE/ |
| 🎨 Visual workflow editor | https://endemicmedia.github.io/FLARE/app/ |
| ⚖️ LLM comparison tool | https://endemicmedia.github.io/FLARE/llm-comparison-tool/ |
| 🎙️ Slopcaster | https://endemicmedia.github.io/FLARE/slopcaster/ |
| 🔀 Simple routing | https://endemicmedia.github.io/FLARE/simple-routing/ |

## ✨ Key Features

- 🤖 **Multi-Model Support** - Query multiple models simultaneously through the [relay](https://llm.endemicmedia.com)
- 🧠 **Intelligent Post-Processing** - Vote, summarize, combine, and analyze responses
- ⚡ **Runs Entirely in the Browser** - The visual editor needs no backend server
- 🎨 **Visual Workflow Editor** - Build FLARE commands as node graphs
- 📊 **Parallel Queries** - Models are queried concurrently with graceful degradation
- 🔧 **Optional Local Backend** - An Express API for development and integrations

## 🎨 Visual Workflow Editor

The visual editor at [`/app/`](https://endemicmedia.github.io/FLARE/app/) (source: `flare-visual-ui/`) lets you build FLARE workflows as node graphs and run them instantly.

**How execution works:** FLARE commands run entirely in your browser on the shared engine (`packages/core`), which queries the selected models in parallel **directly against the relay** at `https://llm.endemicmedia.com`. There is no intermediate FLARE server. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

### 🔑 Relay keys

No key is shipped with the site. Without one, requests are sent keyless; this works only if the relay operator has registered the site's origin as a browser app. To use your own relay key (`rk_...`):

- **Settings gear** — open Settings in the editor, paste your key, and Save; or
- **URL hash** — open the app with `#api_key=rk_...` appended. The key is read from the hash and removed from the URL.

The key is stored **only in your browser** (localStorage key `flareRelayKey`). Values that do not start with `rk_` are ignored.

## 🎯 FLARE Command Syntax

FLARE uses an intuitive curly-brace syntax to define AI orchestration commands:

```javascript
{ flare model:model_name temp:temperature post_processing `your prompt here` }
```

### 📝 Basic Examples

```javascript
// Single model query
{ flare model:auto `Explain quantum computing` }

// Multiple models with voting
{ flare model:auto:fast,auto:large vote `What is the best programming language?` }

// Temperature control (0.0 = deterministic, 1.0+ = creative)
{ flare model:auto temp:0.1 `Count from 1 to 5` }
{ flare model:auto temp:0.9 `Write a creative story opening` }
```

### 🧠 Post-Processing Commands

| Command | Description | Example |
|---------|-------------|---------|
| `sum` | Summarize multiple responses | `{ flare model:auto:fast,auto:large sum `Explain AI` }` |
| `vote` | Select the best response | `{ flare model:auto:fast,auto:large vote `Rate JavaScript 1-10` }` |
| `comb` | Combine all responses | `{ flare model:auto:fast,auto:large comb `List AI benefits` }` |
| `diff` | Compare responses | `{ flare model:auto:fast,auto:large diff `React vs Vue` }` |
| `exp` | Expand responses | `{ flare model:auto exp `Explain machine learning` }` |
| `filter` | Filter quality responses | `{ flare model:auto:fast,auto:large filter `Pros and cons` }` |

### 🎛️ Parameters

- **`model`**: Specify one or more models (see below)
- **`temp`**: Control randomness (0.0-2.0, default: 1.0)
- **Post-processing**: `sum`, `vote`, `comb`, `diff`, `exp`, `filter`, applied in the order written. A post-processing step can name its own model (e.g. `sum:auto:large`); otherwise it uses the first model in `model:`. Several answers with no operation that reduces them are combined as with `comb`.

Unknown parameters are errors. Inside a prompt, write `` \` `` for a backtick, `\\` for a backslash and `\{` for a brace.

> **Note:** nested FLARE commands (a command inside another command's prompt) are not supported — this is part of the recursion roadmap.

### 🤖 Models

The relay offers concrete model ids and routing aliases: `auto` (cheapest suitable model), `auto:fast`, `auto:large`, `auto:thinking` and others. What is available depends on your key or the site's registration; the editor reads the current list from the relay. Old ids from earlier releases (`openai`, `mistral`, `gemini`, ...) are sent as `auto`.

## 🔧 Use Cases

#### Content Generation
```javascript
// Generate multiple perspectives on a topic
{ flare model:auto:fast,auto:large vote `Explain climate change impacts` }

// Create comprehensive summaries
{ flare model:auto:fast,auto:large sum `Benefits of renewable energy` }
```

#### Research & Analysis
```javascript
// Compare different viewpoints
{ flare model:auto:fast,auto:large diff `Pros and cons of remote work` }

// Expand on technical concepts
{ flare model:auto exp `Explain blockchain technology` }
```

#### Creative Writing
```javascript
// Generate creative content with controlled randomness
{ flare model:auto temp:0.9 `Write a sci-fi story opening` }

// Combine different creative approaches
{ flare model:auto:fast,auto:large comb `Create a marketing slogan for AI tools` }
```

#### Quality Assurance
```javascript
// Filter and improve content quality
{ flare model:auto:fast,auto:large filter `Write professional email about project delays` }

// Vote for the best solution
{ flare model:auto:fast,auto:large vote `Best approach to database optimization` }
```

## 🚀 Deployment

`.github/workflows/deploy.yml` runs on pull requests and on pushes to `main`: core and backend tests, UI lint, unit and Playwright tests, the UI build (with `VITE_BASE_PATH=/FLARE/app/`), and assembly of the static site (landing page, `/app/`, `/llm-comparison-tool/`, `/slopcaster/`, `/simple-routing/`, `/shared/relay-client.js`). Only `main` is deployed to GitHub Pages.

One-time repository setup: **Settings → Pages → Source = "GitHub Actions"**.

## 🛠️ Optional: local backend server (development)

> The Node.js/Express backend in `src/` is an **optional local/dev component**. It is **not** part of the deployed GitHub Pages site — the live visual editor executes FLARE in the browser. Use the backend if you want a REST API for integrations or local experimentation.

Requires Node 22.9 or later and a relay key.

```bash
git clone <your-repository-url>
cd FLARE
npm install              # also installs packages/core
cp .env.example .env     # then set RELAY_API_KEY=rk_...
npm start                # builds core, serves on http://127.0.0.1:8080
```

```bash
# Test with curl
curl -X POST http://localhost:8080/process-flare \
  -H "Content-Type: application/json" \
  -d '{"command": "{ flare model:auto temp:0.7 `Write a haiku about AI` }"}'
```

### Configuration

| Variable | Meaning | Default |
|----------|---------|---------|
| `RELAY_API_KEY` | Relay key (required; the server exits without it) | none |
| `RELAY_BASE_URL` | Relay address | `https://llm.endemicmedia.com` |
| `PORT` / `HOST` | Listen address | `8080` / `127.0.0.1` |
| `CORS_ALLOWED_ORIGINS` | Comma-separated browser origins | `http://localhost:5173` |

Rate limits and gateway errors are retried with backoff; the relay itself handles fallback between providers.

### REST API endpoints

```bash
POST /process-flare    # Process a single FLARE command: {"command": "{ flare ... }"}
POST /process-text     # Process a document with embedded FLARE commands: {"text": "..."}
POST /parse-flare      # Parse a command without running it
POST /generate-image   # Image generation (relay media job; seconds with the default model, minutes with auto)
GET  /health           # Health check / diagnostics
```

`/process-text` enables document processing: FLARE commands embedded in natural text are executed and seamlessly replaced with the AI-generated content, producing a coherent final document.

Example client (any language works the same way):

```javascript
const response = await fetch('http://localhost:8080/process-flare', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ command: "{ flare model:auto vote `Best web framework?` }" })
});
const result = await response.json();
```

### Tests

All tests use a mock relay; none sends a real request.

```bash
npm test                    # Unit tests with coverage (c8)
npm run test:parser         # Parser tests only
npm run test:e2e            # In-process API tests
npm --prefix packages/core test
```

### Architecture

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). The backend in `src/` keeps one function per file.

### Troubleshooting

- **401 `missing_api_key`** — no key was sent and the origin is not registered: add a relay key
- **401 `invalid_api_key`** — the key is wrong or revoked
- **429** — rate limit; wait for the time in `Retry-After`
- **Invalid FLARE syntax** — verify `{ flare ... }` structure, model names, and temp range (0.0-2.0)
- **Server won't start** — check `RELAY_API_KEY` is set and port 8080 is free

---

## Model access

Models are served by the [Endemic Media relay](https://llm.endemicmedia.com) through its public API.
