# The FLARE language, version 2.0

One FLARE command asks one or more models a question and turns their answers into
one text. This document describes what `packages/core` does; the machine-readable
cases are in [`packages/core/conformance/corpus.json`](../packages/core/conformance/corpus.json).

```
{ flare `Explain CRDTs in two sentences` }
{ flare model:auto:fast,auto:large max:600 system:`Answer in German.` vote:auto:thinking `Which sort suits nearly sorted data?` }
{ flare model:auto,auto,auto vote strict `Is 1001 prime? Yes or no, then one line why.` }
```

Commands are flat. A command inside another command is an error. Variables are
not part of 2.0.

## Grammar

```ebnf
command   = "{" [ws] "flare" ws { parameter [ws] } prompt [ws] "}" ;
parameter = keyword | key ":" word | "system:" string ;
keyword   = operation | "strict" ;
key       = "model" | "temp" | "temperature" | "max" | "sum" | "vote" | "diff" | "exp" ;
operation = "sum" | "comb" | "vote" | "diff" | "exp" | "filter" ;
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

- the opening of a command (`{ flare `), which would be nesting;
- `{$name}` (a name is letters, digits, `_` or `-`, not starting with a digit or
  `-`). It is **reserved** for references in a later version. Write `\{$name}` for
  the literal text. Other braces, such as JSON or `${name}`, are ordinary text.

To build a command from data, use `printFlare`, which escapes for you.

## Parameters

| Parameter | Value | Default | Effect |
|-----------|-------|---------|--------|
| `model:` | ids separated by commas, no spaces | `auto` | Each listed model is asked the prompt. A repeated id is asked again. |
| `temp:`, `temperature:` | decimal from 0 to 2 | 1 | Sampling temperature of the model calls only. |
| `max:` | whole number above 0 | not sent | `max_tokens` of the first ask of the model calls and of `sum`, `diff`, `exp`. |
| `system:` | backtick string | none | System message of the model calls and of `sum`, `diff`, `exp`. `vote` shows it to the judge as a criterion. |
| `strict` | none | off | A failed operation is an error instead of a fallback, after recovery. |

Each may be written once. Unknown parameters are errors.

**Temperature.** An omitted `temp` is sent as 1. `temp` does not reach the
operations, which use fixed temperatures (table below). The relay passes the value
to the provider; some models ignore it, so 0 does not guarantee the same answer
twice.

**max.** A reasoning model spends `max_tokens` on thinking first, so a small value
can give an empty or a cut-off answer. `max:` limits the first ask only:
[recovery](#recovery) asks again with more room. Allow several hundred to avoid the
extra calls. The relay may lower it to a project's limit. The judge of `vote` gets
no limit, because its reply is not part of the result.

**Model ids** are passed to the relay as written, except ids of the previous
provider (`openai`, `mistral`, `gemini`, ...), which are sent as `auto` and noted
in the diagnostics.

## Operations

Operations run **in the order written**, each on the answers left by the one
before. They are not deduplicated: `exp exp` expands twice. `sum`, `vote`, `diff`
and `exp` may name their own model (`vote:auto:thinking`), per step; otherwise
they ask the first listed model that answered. `comb` and `filter` call no model
and take none. All four model operations are given the question.

| Operation | Answers in → out | Calls | Temperature | What it does | If its call fails |
|-----------|------------------|-------|-------------|--------------|-------------------|
| `vote` | n → 1 | 1 (0 if n = 1) | 0.3 | A judge names the best answer by number. That answer is returned **verbatim**, and the report says which. | first answer |
| `sum` | n → 1 | 1 (0 if n = 1) | 0.5 | A model writes one summary. | answers joined with `---` |
| `diff` | n → 1 | 1 (0 if n = 1) | 0.5 | A model describes how the answers differ. | answers joined with `---` |
| `exp` | n → 1 | 1 | 0.7 | A model expands the first answer, using the others as context. | first answer |
| `comb` | n → 1 | 0 | | Joins the answers under the header "Combined responses from multiple models:". | |
| `filter` | n → ≤ n | 0 | | See below. | |

- When several answers are left at the end, they are combined as by `comb`.
- A `vote`, `sum` or `diff` that receives one answer does nothing and is reported
  as `skipped`. So in `vote sum` the `sum` is skipped.
- **`vote`** also falls back to the first answer when the judge's reply names no
  single answer (`vote_unreadable`). It is one model's opinion, not a count of
  votes.
- **`filter`** is not a quality judge. It removes answers shorter than 20
  characters and answers sharing more than 90% of their words with an earlier one.
  A correct short answer such as `7` is removed. If it would remove every answer,
  it removes none. The report lists what was removed.

Results are values: **model output is never parsed or executed**, even when it
contains a command.

## Recovery

Every model call, those of the operations included, is recovered before it counts
as failed. A first answer that is complete is used as it is.

| The ask ended with | What follows |
|--------------------|--------------|
| an empty answer, a timeout, a broken stream, a network or upstream failure that the retries did not cure | the same model again with `max_tokens` 16000 (or 65536) and a 300 s silence limit, then other models |
| a cut-off answer (`finish_reason: length`) | the same model again with 16000, then 65536; the longest answer is kept if none is complete |
| a `vote` reply naming no answer | up to two other judges, then the first answer (`vote_unreadable`) |
| a refused key or origin, a rate or daily limit, an invalid request, an unknown listed model, the call budget | nothing: the error stands |
| the caller's abort | the run stops |

The other models are, in order: `auto:fast`, `claude-haiku-5-5`,
`kimi-k3.2-flash`, `mimo-v2.6-flash`, `workers-ai/@cf/openai/gpt-oss-120b`
(`recoveryDefaults`), with a growing pause (up to 30 s) while the relay is
restarting or unavailable. A model that refuses `temperature` is asked without it. The model that failed is skipped, and one that the key may not
use is passed over. An operation that called a judge or model is recovered the
same way, and a judge's cut-off reply that already names an answer is enough.

Recovery is bounded:

- A call asks at most 6 times (`maxAttempts`; a vote asks up to 3 judges). Values
  below 1 count as 1.
- No ask after a call's first one starts or goes on more than 10 minutes after the
  run began (`maxDurationMs`), so a model that never responds cannot hold a run.
- Every extra ask counts against `maxCalls`: recovery only uses what the estimate
  leaves of it. A command whose estimate equals the limit is not recovered. The
  backend shares its per-request limit between the commands of a document.
- A rejected request (also 502 `upstream_4xx`) and a refused key or limit from
  another judge end the search.

`recovery: { maxAttempts: 1 }` in the context or the run options switches it off;
`fallbackModels` replaces the list.

`max:` is the room of the first ask. A cut-off or empty answer is asked for again
with more, so the result can be longer than `max:`; the `recovered` diagnostic
says when that happened.

Recovery is reported, not hidden: `recovery` on the model response or operation
report lists every ask, `answeredBy` names the model that wrote the answer, the
diagnostic `recovered` says why, a `recovery` event is sent while it happens, and
`usage.calls` counts every ask. `strict` fails only when recovery is used up.

## Limits

- A run is one command. It may make at most **20** model calls (`maxCalls`). The
  upper bound is computed before the first request (`estimateCalls`): one call per
  listed model, plus one for each `exp` and for each `vote`, `sum` or `diff` that
  can receive more than one answer. A command over the limit sends nothing.
- At most **4** calls are in flight (`concurrency`). Pass one `createLimiter(n)` as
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
| `status` | `ok`, or `degraded` when a model failed, an operation fell back or an answer was cut off. |
| `diagnostics` | What happened, each with `severity` (`info` or `warning`) and `code`. |
| `trace` | One entry per call made, with timing, outcome and usage. |
| `usage` | `calls`, and `tokens`, `promptTokens`, `completionTokens` as reported by the relay. For streamed answers these can be the relay's estimates. |

Diagnostic codes: `model_failed`, `answer_truncated`, `operation_fallback`
(warnings); `operation_skipped`, `answers_filtered`, `answers_combined`,
`recovered`, `legacy_model_id` (information).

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
| `reserved_reference` | an unescaped `{$name}` |
| `unknown_parameter` | a word or key that is not a parameter |
| `duplicate_parameter` | `model`, `temp`, `max`, `system` or `strict` twice |
| `missing_value` | `key:` with nothing after it |
| `unexpected_value` | a value where none is taken (`strict:x`, `comb:x`), or the wrong kind (`system:x`, or a command object whose `system` is not a string or `strict` not a boolean) |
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
- New: `max:`, `system:`, `strict`.
- Operations are no longer deduplicated, and each step keeps its own model.
  `vote:x vote:y` is two votes, not an error.
- `vote` returns a candidate unchanged instead of the judge's rewriting of it.
- Operations receive the question, and default to the first model that answered
  rather than the first one listed.
- `{$name}` is reserved.
- `comb:model` and `filter:model` are errors.
- Commands in fenced code blocks and after `\` are no longer run from documents.
- More than 20 model calls in one command is refused.
