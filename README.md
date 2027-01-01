# FLARE: Fractal Language for Autonomous Recursive Expansion

The FLARE language provides a powerful framework for recursive AI prompting. The ability to specify models, control response variability, and apply advanced post-processing functions enables developers to extract the most value from their AI tools. By leveraging multiple models, they can ensure diverse and accurate responses, similar to the "wisdom of the (llm) crowd" while post-processing functions like summarizing, combining, or contrasting these responses allow for nuanced and comprehensive outputs. This flexibility makes FLARE a versatile and valuable language for AI tool development.

> **MVP scope:** the current release executes *flat* FLARE commands (one command at a time, multiple models, post-processing). Recursive / nested FLARE commands are on the roadmap.

## 🌐 Try it live

FLARE ships as a static site on GitHub Pages — no installation or server required:

| Page | URL |
|------|-----|
| 🏠 Landing page (use cases and measurements) | https://endemicmedia.github.io/FLARE/ |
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

FLARE uses an intuitive curly-brace syntax to define AI orchestration commands. The full grammar, operators, limits and error codes are in [docs/LANGUAGE.md](docs/LANGUAGE.md) (version 2.0).

```javascript
{ flare model:a,b temp:0.5 max:600 system:`...` strict vote:judge `your prompt here` }
```

Only the prompt is required.

### 📝 Basic Examples

```javascript
// The smallest command: model defaults to auto
{ flare `Explain quantum computing` }

// Two models answer, a third picks one answer, returned unchanged
{ flare model:auto:fast,auto:large max:600 vote:auto:thinking `Which sort suits nearly sorted data?` }

// A system prompt, and an error instead of a silent fallback if the summary fails
{ flare model:auto,auto system:`Answer in German.` sum strict `Explain CRDTs` }
```

### 🧠 Post-Processing Commands

| Command | Description |
|---------|-------------|
| `sum` | A model writes one summary of the answers |
| `vote` | A judge names the best answer, which is returned verbatim |
| `comb` | Join the answers |
| `diff` | A model describes how the answers differ |
| `exp` | A model expands the first answer |
| `filter` | Drop answers under 20 characters and near-duplicates (not a quality judge) |
| `majority` | The short answer most models gave, counted without a judge; stops as soon as more than half agree |

Operations run in the order written and are not deduplicated. `sum`, `vote`, `diff` and `exp` can name their own model (`sum:auto:large`); otherwise they use the first model that answered. Several answers that no operation reduced are combined as with `comb`.

### 🎛️ Parameters

- **`model`**: one or more model ids, separated by commas (default `auto`; a repeated id is asked again)
- **`temp`**: 0 to 2 (1 is sent when omitted)
- **`max`**: most tokens of an answer (`max_tokens`)
- **`system`**: system prompt, as a backtick string
- **`strict`**: a failed operation is an error instead of a fallback

- **`first`**, **`check`**: ask one or two models first, and the listed ones only if the two differ or the check says no
- **`let`** / **`{$name}`**: in a document, use one command's result in another (editor, library and `/process-text`)

Unknown parameters are errors. Inside a prompt, write `` \` `` for a backtick, `\\` for a backslash and `\{` for a brace. `\{$name}` is literal text. See [docs/LANGUAGE.md](docs/LANGUAGE.md).

A command may make at most 20 model calls, with at most 4 in flight.

> **Note:** nested FLARE commands (a command inside another command's prompt) are not supported; they are on the roadmap. Variables link the flat commands of one text (`let:` and `{$name}`).

### 🤖 Models

The relay offers concrete model ids and routing aliases: `auto` (cheapest suitable model), `auto:fast`, `auto:large`, `auto:thinking` and others. What is available depends on your key or the site's registration; the editor reads the current list from the relay. Old ids from earlier releases (`openai`, `mistral`, `gemini`, ...) are sent as `auto`.

## 🔧 Use Cases

Use FLARE when you want **several independent opinions on one question, combined once**. It is not a way to get a better answer to a question one model already handles: in our small benchmark (6 text-task runs) FLARE took 49 s against 93 s for a hand-written agent pipeline and 12 s for one plain call, and blind quality did not separate the three (8.1, 7.8, 8.3 out of 10).

| Good for | Not good for |
|---|---|
| Reviewing a pasted function or small diff | Easy questions (one call is faster and as good) |
| Risk lists, pre-mortems, test ideas | Fixing bugs in a repository (no tools) |
| A recommendation under known constraints | Current facts or sources (no search) |
| A second opinion (`diff`), drafts to choose from (`comb`) | Code that must pass tests (no iteration) |
| A fixed, bounded step inside a script or agent | Long multi-step planning |

Method, numbers and limits: [docs/RESEARCH.md](docs/RESEARCH.md). The review that led to the current release: [docs/REVIEW.md](docs/REVIEW.md). Real outputs: [docs/EXAMPLES.md](docs/EXAMPLES.md).

### Command examples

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

## 🧰 FLARE as a tool (command line and MCP)

An agent or a script can call a panel of models as one step. Both tools run on your machine, call the relay directly and read `RELAY_API_KEY` (and optionally `RELAY_BASE_URL`) from the environment. Neither needs the backend server. Set them up once:

```bash
npm install && npm run build:core   # in the repository
npm link                            # optional: puts `flare` and `flare-mcp` on PATH
export RELAY_API_KEY=rk_...
```

Without `npm link`, use `node src/flare.js` and `node src/flareMcp.js`. Behind an HTTP proxy, also set `NODE_USE_ENV_PROXY=1`.

### Command line

```bash
flare '{ flare model:auto,auto:large vote `Tabs or spaces?` }'

# Pass content as a variable: it is inserted as plain text, so it needs no escaping
git diff | flare --var-file diff=- '{ flare model:auto:fast,auto:large sum `Review this diff: {$diff}` }'

flare --estimate '{ flare model:a,b,c sum `Q` }'   # most model calls, asks nothing
```

The argument (or standard input) is one command, or a text whose embedded commands are all run and replaced. The result goes to standard output and warnings, such as a model that was dropped or replaced, to standard error. `--json` prints the full report, `--stream` shows the answers on standard error as they are written, `--wait-all` waits for every model, `--timeout <seconds>` limits the run. Exit status: 0 answered, 1 failed, 2 invalid input. `flare --help` lists everything.

### MCP server

`flare-mcp` is a Model Context Protocol server over stdio. Add it to your client's configuration, with the key in its environment (do not commit that file):

```json
{
  "mcpServers": {
    "flare": {
      "command": "node",
      "args": ["/path/to/FLARE/src/flareMcp.js"],
      "env": { "RELAY_API_KEY": "rk_..." }
    }
  }
}
```

| Tool | Arguments | Returns |
|------|-----------|---------|
| `flare_panel` | `prompt`; optional `models`, `operation`, `judge`, `system`, `max_tokens`, `temperature`, `exact` | One reduced answer, with warnings |
| `flare_run` | `command`; optional `variables` | The result of a command or text |
| `flare_models` | | Model ids |

A panel usually takes tens of seconds and can take minutes. Raise your client's tool timeout if it is short; the server sends progress notifications to clients that ask for them.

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
| `MAX_CALLS_PER_COMMAND` | Model calls one command may make | `20` |
| `MAX_CALLS_PER_REQUEST` | Model calls one request may make (all commands of a text) | `60` |
| `MAX_COMMANDS_PER_DOCUMENT` | Commands in one `/process-text` body | `20` |
| `CONCURRENCY` | Model calls in flight for one request | `4` |
| `MAX_RELAY_CONCURRENCY` | Model calls in flight for the whole server | `64` |
| `REQUEST_TIMEOUT_MS` | Deadline of `/process-flare` and `/process-text` | `1200000` |
| `IMAGE_TIMEOUT_MS` | Deadline of `/generate-image` | `900000` |
| `SHUTDOWN_GRACE_MS` | How long requests may finish after SIGTERM | `10000` |

Request bodies are limited to 100 KB. Rate limits and gateway errors are retried with backoff; the relay itself handles fallback between providers. On SIGTERM or SIGINT the server takes no new requests, lets running ones finish, then aborts them. A key that is restricted to web origins cannot be used by the backend, which sends no `Origin`.

### REST API endpoints

| Endpoint | Body | Answer |
|----------|------|--------|
| `POST /process-flare` | `command` or `spec`, `options`, `variables`, `stream` | `result`, `status`, `diagnostics`, `trace`, `usage`, `modelResponses`, `operations` |
| `POST /process-text` | `text`, `options` | `processedText`, `commands` (one report each), `status`, `usage` |
| `POST /parse-flare` | `command` or `spec` | `parsed`, `spec`, `printed`, `estimate`, `ast` (positions) |
| `POST /estimate` | `command`, `spec` or `text`, `options` | call estimate and whether the limits allow it |
| `POST /generate-image` | `prompt`, `model`, `width`, `height`, `seed`, `count`, `options` | image URL(s); seconds with the default model, minutes with `auto` |
| `GET /models` | | text models of the relay, aliases first |
| `GET /media-models` | `?modality=image` optional | image and audio models |
| `GET /examples` | | example commands |
| `GET /api/info` | | description and the limits in force |
| `GET /health` | | diagnostics |

- `options` is `{ maxCalls, maxTotalCalls, concurrency, timeoutMs, stragglers, cache }`. A request can lower a server limit, never raise it. `stragglers: false` waits for every model; `{ quorum, graceMs }` sets when a `vote`, `sum` or `exp` goes on without the rest. `cache: true` reuses candidate answers to the same model, prompt and settings, from a memory cache the server's requests share.
- `variables` of `/process-flare` are the values of `{$name}`, as strings.
- `spec` is the command as data: `{ prompt, model, temp, maxTokens, system, strict, operations: [{ name, model }] }`.
- `"stream": true` answers as server-sent events: `run-start`, `model-start`, `delta` (text as it arrives), `model-end`, `operation-start`, `operation-end`, `retry` (a call waits before it is sent again), then `result` or `error`.
- Errors are JSON: `{ "success": false, "error": "...", "code": "..." }`. Parse errors add `start`, `end`, `line`, `column`. Status 400 is a request that cannot run (nothing was sent, or the relay does not have the model), 429 a relay rate limit, 502/503 a relay failure, 504 a timeout.

`/process-text` runs the commands of a document in parallel and puts each result in place of its command, in the order of the text. Commands that are invalid or over the call budget stay in the text; commands that fail while running are replaced by an error note. A text with too many commands or calls is refused before anything is sent.

Example client (any language works the same way):

```javascript
const response = await fetch('http://localhost:8080/process-flare', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ command: "{ flare model:auto,auto:large vote `Best web framework?` }" })
});
const { result, status, usage } = await response.json();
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
