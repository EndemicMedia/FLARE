# The FLARE language, version 2.0

One FLARE command asks one or more models a question and turns their answers into
one text. This document describes what `packages/core` does; the machine-readable
cases are in [`packages/core/conformance/corpus.json`](../packages/core/conformance/corpus.json).

```
{ flare `Explain CRDTs in two sentences` }
{ flare model:auto:fast,auto:large max:600 system:`Answer in German.` vote:auto:thinking `Which sort suits nearly sorted data?` }
{ flare model:auto,auto,auto vote strict `Is 1001 prime? Yes or no, then one line why.` }
```

Commands are flat. A command inside another command is an error. A command in a
document can use the result of another through [variables](#variables).

## Grammar

```ebnf
command   = "{" [ws] "flare" ws { parameter [ws] } prompt [ws] "}" ;
parameter = keyword | key ":" word | "system:" string ;
keyword   = operation | "strict" | "exact" ;
key       = "model" | "temp" | "temperature" | "max" | "sum" | "vote" | "diff" | "exp"
          | "let" | "first" | "check" ;
operation = "sum" | "comb" | "vote" | "diff" | "exp" | "filter" | "majority" ;
reference = "{$" name "}" ;                    (* inside prompt and system strings *)
name      = ( letter | "_" ) { letter | digit | "_" | "-" } ;
word      = wchar { wchar } ;                  (* wchar: not whitespace, "`", "{" or "}" *)
prompt    = string ;
string    = "`" { char | "\" any } "`" ;       (* char: not "`" or "\" *)
```

Parameters are separated by whitespace and may be written in any order. The prompt
comes last. Surrounding whitespace is trimmed from the prompt and the system
prompt; neither may then be empty. A command may span several lines.

### Escapes

Inside backticks:

| Written | Means |
|---------|-------|
| `` \` `` | a backtick |
| `\\` | a backslash |
| `\{` | a brace |

Any other backslash is kept as written. Two things may not appear unescaped:

- the opening of a command (`{ flare `), which would be nesting.

`{$name}` (a name is letters, digits, `_` or `-`, not starting with a digit or
`-`) is a [reference](#variables). Write `\{$name}` for the literal text. Other
braces, such as JSON or `${name}`, are ordinary text.

To build a command from data, use `printFlare`, which escapes for you.

## Parameters

| Parameter | Value | Default | Effect |
|-----------|-------|---------|--------|
| `model:` | ids separated by commas, no spaces | `auto` | Each listed model is asked the prompt. A repeated id is asked again. |
| `temp:`, `temperature:` | decimal from 0 to 2 | 1 | Sampling temperature of the model calls only. |
| `max:` | whole number above 0 | not sent | `max_tokens` of the first ask of the model calls and of `sum`, `diff`, `exp`. |
| `system:` | backtick string | none | System message of the model calls and of `sum`, `diff`, `exp`. `vote` shows it to the judge as a criterion. |
| `strict` | none | off | A failed operation is an error instead of a fallback, after recovery. |
| `exact` | none | off | The prompt goes only to models the command names. See [Recovery](#recovery). |
| `let:` | a name | none | Names the result for [references](#variables). |
| `first:` | one or two ids | none | Models asked before the listed ones. See [Escalation](#escalation). |
| `check:` | one id | none | Judges the answer of a single `first:` model. |

Each may be written once. Unknown parameters are errors.

**Temperature.** An omitted `temp` is sent as 1. `temp` does not reach the
operations, which use fixed temperatures (table below). The relay passes the value
to the provider; some models ignore it, so 0 does not guarantee the same answer
twice.

**max.** A ceiling on the answer, with one exception: an **empty** answer is asked
again with more room (16000 tokens or more), because returning nothing is worse
than exceeding the cap. A
reasoning model spends `max_tokens` on thinking first, so a small value can give an
empty or a cut-off answer; a cut-off answer is kept, marked `answer_truncated`,
and not asked for again. Without `max:`, [recovery](#recovery) asks again with more
room. Allow several hundred. The relay may lower it to a project's limit. The judge
of `vote` gets no limit, because its reply is not part of the result.

**Model ids** are passed to the relay as written, except ids of the previous
provider (`openai`, `mistral`, `gemini`, ...), which are sent as `auto` and noted
in the diagnostics.

## Operations

Operations run **in the order written**, each on the answers left by the one
before. They are not deduplicated: `exp exp` expands twice. `sum`, `vote`, `diff`
and `exp` may name their own model (`vote:auto:thinking`), per step; otherwise
they ask the first listed model that answered itself (if another model stood in
for every one, the first stand-in). `comb` and `filter` call no model
and take none, nor does `majority`. All four model operations are given the question.

| Operation | Answers in → out | Calls | Temperature | What it does | If its call fails |
|-----------|------------------|-------|-------------|--------------|-------------------|
| `vote` | n → 1 | 1 (0 if n = 1) | 0.3 | A judge names the best answer by number. That answer is returned **verbatim**, and the report says which. | first answer |
| `sum` | n → 1 | 1 (0 if n = 1) | 0.5 | A model writes one summary. | answers joined with `---` |
| `diff` | n → 1 | 1 (0 if n = 1) | 0.5 | A model describes how the answers differ. | answers joined with `---` |
| `exp` | n → 1 | 1 | 0.7 | A model expands the first answer, using the others as context. | first answer |
| `comb` | n → 1 | 0 | | Joins the answers under the header "Combined responses from multiple models:". | |
| `filter` | n → ≤ n | 0 | | See below. | |
| `majority` | n → 1 | 0 | | The answer that more than half of the listed models gave, verbatim. | the first of the most frequent answers |

- When several answers are left at the end, they are combined as by `comb`.
- A `vote`, `sum` or `diff` that receives one answer does nothing and is reported
  as `skipped`. So in `vote sum` the `sum` is skipped.
- **`vote`** also falls back to the first answer when the judge's reply names no
  single answer (`vote_unreadable`). A reply that weighs several answers
  ("Response 1: wrong. Response 2: right.") or says which one is not it ("Not 1")
  names none, unless the number stands alone on the first line. It is one model's
  opinion, not a count of votes.
- **`vote`** over identical answers (ignoring surrounding space) asks no judge: it
  is reported as `skipped` with `reason: 'identical'`.
- **`filter`** keeps repeated answers when a `majority` follows it, because
  `majority` counts them.
- **`filter`** is not a quality judge. It removes answers shorter than 20
  characters and answers sharing more than 90% of their words with an earlier one.
  A correct short answer such as `7` is removed. If it would remove every answer,
  it removes none. The report lists what was removed.

- **`majority`** is for short answers: a label, a number, yes or no. Answers are
  equal when they differ only in case, spacing, surrounding quotes or emphasis
  and end punctuation; `7` and `seven` differ. It needs more than half of the
  models **asked** (2 of 3, 3 of 4), so failed models count against it. Without
  that the run is `degraded` (`no_majority`), and under `strict` it is an error.
  When `majority` is the first operation, the remaining models are cancelled as
  soon as a majority exists (`errorCode: 'not_needed'`, which does not degrade
  the run); `stragglers: false` waits for all. It is otherwise never cut short by
  the rule for slow models. With one model it is `skipped`, as it is after a
  `vote` or `majority` that already chose one answer. Equal answers written by one
  stand-in model count once, and an answer of which nothing is left (`...`) counts
  for none.

Results are values: **model output is never parsed or executed**, even when it
contains a command.

## Escalation

```
{ flare first:auto:fast,auto:small model:auto:large,auto:large,auto:large vote `Is 221 prime? Yes or no.` }
{ flare first:auto:fast check:auto:small model:auto:large,auto:small sum `Name the risks of this plan: ...` }
```

`first:` asks before the listed models, and these are asked only when needed.
Write it in one of two ways, anything else is `invalid_escalation`:

- **`first:a,b`**: both are asked. If their answers are equal, in the sense of
  `majority`, the first one is the result. This suits short answers; two pieces
  of prose are practically never equal.
- **`first:a check:j`**: `a` is asked, then `j` is asked whether the answer is
  correct and complete. Only a reply starting with `yes` accepts it.

Otherwise the command runs as written, with the listed models and operations. The
first answers are not handed on to them, not even by the cache, which keeps the
two stages apart. A check that gives no usable verdict is
the warning `check_failed`. The listed models are also asked when a
first call fails or is cut off, when the check gives no usable verdict or another
model had to give it, and when one stand-in wrote both first answers. The first
stage may use at most half of the models' time.

The result has `escalation: { escalated, reason, responses }` (`agreed`,
`passed`, `disagreed`, `rejected`, `failed`), the diagnostic `escalated` or
`not_escalated`, and trace entries of kind `first` and `check`. When not
escalated, `modelResponses` are `not_needed` and the operations `skipped`. The
call estimate counts every stage: `first:a,b model:x,y,z vote` is at most 6.

## Variables

```
{ flare let:risks `List three risks of a four-day week.` }
{ flare let:benefits `List three benefits of a four-day week.` }
{ flare `Should we try it? Risks: {$risks} Benefits: {$benefits}` }
```

`let:name` names the result of a command. `{$name}` in the prompt or system
prompt of another command of the same document is replaced by that result.

- **One document is one scope.** A reference may come before or after the command
  it names. Names are case-sensitive. Commands in fenced code name nothing.
- **Order.** A command starts when the results it uses are there; commands that
  do not depend on each other run in parallel, under one concurrency limit.
- **Plain text.** The result is inserted into the already parsed command. It is
  never parsed: it cannot add a parameter, a command or a reference, whatever it
  contains.
- **Errors found before any request**, per command: `unknown_reference` (no
  command has the name), `cyclic_reference` (a command needs its own result,
  directly or through others), `duplicate_name` (on each command of that name),
  and `dependency_failed` (it uses a command that cannot run). Such a command
  stays in the text; the others run.
- **Errors found while running.** A command that uses a failed one is not run
  (`dependency_failed`). A `degraded` result is passed on like any other.
- **One budget.** Each command may make at most `maxCalls` (20) calls and the
  runnable commands of the document together at most `maxTotalCalls` (60). Over
  that, nothing is sent (`budget_exceeded`). Recovery uses what is left of it.

Run a document with `executeFlareDocument(text, context, options)` or the
backend's `/process-text`; `planFlareDocument(text)` checks it without a request.
A single command with a reference needs `options.variables`, or it is refused
with `unknown_reference`. In the visual editor, "Name of the result" under
Command options of a Prompt writes `let:`, `{$name}` in another Prompt uses it
(`\{$name}` is that text), and "Ask the connected models" writes `first:` and
`check:`.

## Cache

Off by default. With `cache: createMemoryCache()` (or any `{ get, set }`) in the
context or run options, the answer of a model is reused for the same model id,
prompt, system prompt, temperature and `max`, so that running again with another
operation asks only for the operation. A repeated id keeps one entry per
repetition. Operations, `check:`, failed, cut-off and substituted answers are not
cached. A cached answer has `cached: true`, costs no call, and the diagnostic
`answers_cached` says so. `auto` ids are cached under their name, whichever model
answered.

## Streaming events

With `onEvent`, text arrives as `delta` events: `kind`, `index`, the model
listed (`model`), the model asked (`asked`), `stream` and `text`. `stream` names
one HTTP answer. A retry or recovery starts a new one, and two can run at once,
so collect text per `stream` and show one of them. The pieces are a preview: the
text that counts is in `model-end`, `operation-end` and the result. The backend
sends the same events when a request has `stream: true`.

## Slow models

For `vote`, `sum` and `exp` (as the first operation other than `filter`), a run
does not wait for the slowest model. Once **most** listed models have answered
(2 of 3, 3 of 4, 3 of 5) have answered or failed, at least one of them with an
answer, it waits a grace period, half as long again as that took
but at least 15 s and at most 60 s, then cancels the rest. A dropped model has
`errorCode: 'dropped'`, the diagnostic `model_dropped` says so and the run is
`degraded`; what it had written is kept in `partial` and never used. With one or two models, and for `diff`, `comb` or no operation, every
model is waited for. The run option `stragglers: false` waits for all;
`stragglers: { quorum, graceMs }` sets the rule. The editor has both under
Settings, "Slow models and reuse", and a "Use the answers so far" button during a
run.

## Recovery

Every model call, those of the operations included, is recovered before it counts
as failed. A first answer that is complete is used as it is.

| The ask ended with | What follows |
|--------------------|--------------|
| an empty answer or a timeout | the same model again **and** another model, at the same time when a call is free; the first complete answer is used |
| a broken stream, a network or upstream failure that the retries did not cure | the same model again, then other models |
| a cut-off answer (`finish_reason: length`) | without `max:`, the same model again with 16000, then 65536; the longest answer is kept if none is complete. With `max:`, it is kept at once |
| a `vote` reply naming no answer | up to two other judges, then the first answer (`vote_unreadable`) |
| a refused key or origin, a rate or daily limit, an invalid request, an unknown listed model, the call budget | nothing: the error stands |
| the caller's abort | the run stops |

Without `max:`, or after an empty answer, later asks use `max_tokens` 16000 (the same model may get 65536)
and a 300 s silence limit.

The other models are, in order: `auto:fast`, `claude-haiku-5-5`,
`kimi-k3.2-flash`, `mimo-v2.6-flash`, `workers-ai/@cf/openai/gpt-oss-120b`
(`recoveryDefaults`). Two models that fail are given **different** fallbacks, and
models the command does not list are preferred, so that answers stay independent.
A fallback that failed is not tried again in the run, and a model that refused
`temperature` is asked without it. A model the key may not use is passed over. An
operation that called a judge or model is recovered the same way, and a judge's
cut-off reply that already names an answer is enough.

**`exact`** forbids other models: a listed model is only asked again itself, and
another judge or summarizer can only be a model the command names. Without it,
recovery sends the prompt to the models above, which may be other vendors'. Use it
for confidential prompts. `auto` ids are routing names: the relay chooses the model.

**Another model is never silent.** When a fallback wrote a model's answer or an
operation's result, the response or report has `substitute`, the diagnostic
`model_substituted` (a warning) says so and the run is `degraded`. `answeredBy`
names the model that wrote the text, also in `vote`'s `choice`; when two answers
turn out to be by one model, the diagnostic says so.

Recovery is bounded:

- A call asks at most 6 times (`maxAttempts`; a vote asks up to 3 judges). Values
  below 1 count as 1.
- Every ask, the first included, ends after 5 minutes (`askTimeoutMs`) even if the
  model keeps sending keep-alives.
- No ask starts or goes on more than 10 minutes after the run began
  (`maxDurationMs`). The models stop early enough to leave each operation 2 minutes
  (`operationReserveMs`; at most half of the run in all), and an operation's first
  ask uses at most half of what is left, so that another can follow. A model still
  queued when its time is over is not sent.
- Every extra ask counts against `maxCalls`: recovery only uses what the estimate
  leaves of it. A command whose estimate equals the limit is not recovered. The
  backend shares its per-request limit between the commands of a document.
- After 6 asks in a row found the relay unavailable, no call of the run is
  recovered further.
- A rejected request (also 502 `upstream_4xx`) and a refused key or limit from
  another judge end the search.

`recovery: { maxAttempts: 1 }` in the context or the run options switches it off;
`fallbackModels` replaces the list.

Recovery is reported, not hidden: `recovery` on the model response or operation
report lists every ask (`cancelled` for one that was no longer needed),
`answeredBy` names the model that wrote the answer, a `recovery` event is sent
while it happens, and `usage.calls` counts every ask. `strict` fails only when
recovery is used up.

## Limits

- A run is one command (a document is several, see [Variables](#variables)). It may make at most **20** model calls (`maxCalls`). The
  upper bound is computed before the first request (`estimateCalls`): one call per
  listed model and per `first:` model, one for `check:`, plus one for each `exp` and for each `vote`, `sum` or `diff` that
  can receive more than one answer. A command over the limit sends nothing.
- At most **4** calls are in flight (`concurrency`); a parallel ask of recovery is
  made only when one of them is free. Pass one `createLimiter(n)` as
  `limiter` to several runs to cap them together.
- Retries of one request after a rate limit, gateway error or broken stream are not
  counted. The asks of [recovery](#recovery) are counted: they use what the
  estimate leaves of `maxCalls`.
- Model calls are streamed, so an answer may take longer than the relay's gateway
  waits for a silent request (about 30 s).

## Result

| Field | Content |
|-------|---------|
| `result` | The one text. |
| `modelResponses` | One entry per listed model, in order: answer or error, answering model, usage, `finishReason`. |
| `operations` | One report per step: `applied`, `fallback` or `skipped`; `choice` for `vote`; `dropped` for `filter`. |
| `status` | `ok`, or `degraded` when a model failed or was dropped, another model wrote a text, an operation fell back or an answer was cut off. |
| `diagnostics` | What happened, each with `severity` (`info` or `warning`) and `code`. |
| `trace` | One entry per call made, with timing, outcome and usage. |
| `usage` | `calls`, and `tokens`, `promptTokens`, `completionTokens` as reported by the relay. For streamed answers these can be the relay's estimates. |

Diagnostic codes: `model_failed`, `model_dropped`, `model_substituted`,
`answer_truncated`, `operation_fallback`, `check_failed` (warnings); `operation_skipped`, `answers_filtered`, `answers_combined`,
`recovered`, `legacy_model_id`, `model_not_needed`, `answers_cached`, `escalated`,
`not_escalated` (information).

A failed model does not fail the run while another answers, also under `strict`.
`strict` covers operations only.

## Errors

All grammar errors are `FlareParseError` with `code`, `start`, `end` (offsets into
the command), `line` and `column`.

| Code | Cause |
|------|-------|
| `empty_input` | nothing to parse |
| `syntax` | not `{ flare ... }`, or text outside the braces |
| `unterminated_string` | a backtick string is not closed |
| `missing_prompt` | no prompt before `}` |
| `empty_prompt` | the prompt is blank |
| `nested_command` | a command inside a command |
| `invalid_name` | a `let:` value that is not a name |
| `invalid_escalation` | `first:` or `check:` not in one of the two forms |
| `unknown_parameter` | a word or key that is not a parameter |
| `duplicate_parameter` | `model`, `temp`, `max`, `system`, `strict`, `exact`, `let`, `first` or `check` twice |
| `missing_value` | `key:` with nothing after it |
| `unexpected_value` | a value where none is taken (`strict:x`, `comb:x`), or the wrong kind (`system:x`, or a command object whose `system` is not a string or `strict` or `exact` not a boolean) |
| `no_model` | `model:` lists no id |
| `invalid_model` | `vote:true` and the like, a list after an operation (`vote:a,b`), or an id that cannot be written |
| `invalid_temperature`, `temperature_out_of_range` | not a plain decimal, or outside 0 to 2 |
| `invalid_max_tokens` | not a whole number above 0 |
| `empty_system` | the system prompt is blank |
| `unknown_operation` | only for command objects given to `printFlare` or the engine |

Errors of a run:

| Error | When |
|-------|------|
| `FlareBudgetError` (`budget_exceeded`) | the command could exceed `maxCalls`; nothing was sent |
| `FlareApiError` | every model failed (the code of the first failure) |
| `FlareReferenceError` | a `{$name}` or `let:` that cannot be resolved (see [Variables](#variables)) |
| `FlareStrictError`, a `FlareApiError` | `strict` and an operation failed (`operation`, `report`, the failure's code or `vote_unreadable`) |
| the signal's reason | the run was aborted |

## Commands in documents

`findFlareCommands` locates the commands in a longer text.

- Fenced code blocks (lines opening with ```` ``` ```` or `~~~`) are not scanned.
  An unclosed fence hides everything after it. Inline code spans are scanned.
- `\{ flare` is literal text. The backslash is left in the document.
- A command containing a command is reported whole, and then fails to parse.
- A command with unknown or invalid parameters is still found; running it fails.
  Unfinished text that is not a command is left alone.

## Changes from 1.x

- `model:` is optional.
- New: `max:`, `system:`, `strict`, `exact`.
- Operations are no longer deduplicated, and each step keeps its own model.
  `vote:x vote:y` is two votes, not an error.
- `vote` returns a candidate unchanged instead of the judge's rewriting of it.
- Operations receive the question, and default to the first model that answered
  rather than the first one listed.
- `{$name}` is a reference; `let:` names a result.
- New: `majority`, `first:`, `check:`, an opt-in cache and `delta` events.
- `comb:model` and `filter:model` are errors.
- Commands in fenced code blocks and after `\` are no longer run from documents.
- More than 20 model calls in one command is refused.
