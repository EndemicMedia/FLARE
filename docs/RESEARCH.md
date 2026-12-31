# Research: where FLARE helps and where it does not

FLARE asks several models the same question in parallel and reduces the answers once. This page compares that with a sequential agent pipeline and with one plain call. It reports two rounds of measurements: **before** (commit `0ccb0bd`) and **after** (the release that added the straggler rule, per-ask time limits and honest recovery).

The samples are very small. Read the large differences and ignore the small ones.

## Summary

- On short text tasks FLARE took **49 s**, the agent pipeline **93 s** (77 s with its workers in parallel) and one call **12 s**.
- **Quality did not separate the three.** In the second round one call scored as high as FLARE or slightly higher (8.3 against 8.1; agent 7.8). The first round had FLARE ahead (9.0, 8.3, 7.3). The difference between rounds is as large as the differences between conditions.
- FLARE used about **nine times the tokens** of one call, about the same as the agent.
- On hard tasks FLARE became much faster (144 s instead of about 10 minutes on the puzzle), but **one call was still faster and just as correct**.
- Use FLARE when you want several independent opinions. Do not use it expecting a better answer to a question one model already handles.

## Use cases

| Where FLARE can help | Command shape | Why | Evidence |
|---|---|---|---|
| Review of a pasted function or small diff | 3 models, `sum` | Independent reviewers, no plan needed | Measured: faster than the agent; one call also found all seven defects in the second round |
| Risk list, pre-mortem, test-case ideas | 3 models, `sum` | Breadth | Measured; no quality gain shown in the second round |
| One recommendation under known constraints | 3 models, `vote` | One coherent answer, returned unchanged | Measured; quality level with one call |
| Second opinion on facts or a translation | 2 models, `diff` | Disagreement shows what to check | Reasoned, not measured |
| Classifying or extracting from one text | 3 small models, `majority` | Stops at the first majority, no judge call | Ran once as an example (5 s); not compared |
| Several drafts to choose from | n models, `comb` | No coordination needed | Reasoned |
| Fixed step inside a script or an agent | any (CLI or MCP server) | One bounded, traceable call with an estimate beforehand | Reasoned |

| Where FLARE loses | Why |
|---|---|
| Easy questions | One call is about 4 times faster, much cheaper and, here, as good |
| Hard questions one good model already answers | The panel adds waiting and tokens (puzzle and code tasks below) |
| Fixing a bug in a repository | It cannot read files or run anything |
| Current facts, research with sources | No search |
| Code that must pass tests | It cannot run a test and repair the code |
| Long multi-step work | Flat commands only; `let:` passes text between commands but there is no planning or tool use |

## Method

The same relay models and FLARE's own client were used for every condition, with `max:8000` and temperature 0.7.

- **FLARE:** `deepseek-v4.1-flash`, `kimi-k3.2-flash` and `mimo-v2.6-flash` in parallel, then `sum` or `vote` by deepseek (4 calls when nothing needs recovery). In the second round the new defaults applied.
- **Agent:** deepseek plans, kimi and mimo each do a part, deepseek writes and then checks (5 calls in sequence). "Parallel workers" is calculated from the same runs, not run separately. For code, the agent wrote the function, ran four example tests and revised.
- **Single:** one deepseek call.
- **Tasks:** a code review with seven seeded defects, a database decision, a launch pre-mortem (two runs each); a lamp puzzle and a function with 19 hidden tests.
- **Judging:** blind, 0 to 10, two judge models per run with the answer order reversed between them. Each judge always saw one fixed order, so order and judge are not separated.

## Before

| Text tasks, 6 runs | FLARE | Agent, sequential | Agent, parallel workers | Single |
|---|---|---|---|---|
| Code review | 40.6 s | 89.3 s | 68.2 s | 13.0 s |
| Decision | 69.3 s | 66.5 s | 55.9 s | 13.4 s |
| Pre-mortem | 51.0 s | 98.1 s | 79.8 s | 15.8 s |
| **Mean time** | **53.6 s** | **84.6 s** | **68.0 s** | **14.1 s** |
| Model calls | 4 | 5 | 5 | 1 |
| Tokens, mean | 6,855 | 6,910 | 6,910 | 880 |

| Blind score (12 judgements) | FLARE | Agent | Single |
|---|---|---|---|
| Code review | 8.5 | 8.8 | 7.0 |
| Decision | 9.5 | 8.3 | 7.3 |
| Pre-mortem | 9.0 | 8.0 | 7.5 |
| **Mean** | **9.0** | **8.3** | **7.3** |

Judges: `glm-5.4` and `qwen3.8-max`; three of the latter's six judgements were in fact written by `claude-haiku-5-5` through recovery.

## After

| Text tasks, 6 runs | FLARE | Agent, sequential | Agent, parallel workers | Single |
|---|---|---|---|---|
| Code review | 49.8 s | 92.5 s | 75.1 s | 13.4 s |
| Decision | 41.2 s | 89.4 s | 76.8 s | 9.8 s |
| Pre-mortem | 56.6 s | 95.7 s | 78.0 s | 13.8 s |
| **Mean time** | **49.2 s** | **92.5 s** | **76.6 s** | **12.3 s** |
| Model calls | 4 | 5 | 5 | 1 |
| Tokens, mean | 7,194 | 7,112 | 7,112 | 804 |

FLARE stopped waiting for the third model in 2 of the 6 runs (15 s after the second answer). Such a run is marked `degraded`.

| Blind score (12 judgements) | FLARE | Agent | Single |
|---|---|---|---|
| Code review | 8.5 | 8.8 | 8.5 |
| Decision | 8.8 | 8.0 | 8.8 |
| Pre-mortem | 7.0 | 6.8 | 7.8 |
| **Mean** | **8.1** | **7.8** | **8.3** |

Judges: `glm-5.4` and `claude-haiku-5-5`, both required to answer as themselves (`exact`). The haiku judge gave one FLARE pre-mortem a 2 where the other two judges of it gave 9 and 7; it is included.

The first judging pass used the same two judges as before. `qwen3.8-max` mostly failed and recovery handed its judgements to `deepseek-v4.1-flash`, which had written answers itself. Those results are not in the table above. (One pre-mortem run was judged again because the agent had not finished when the judging started.) That first pass, substitutions included (12 judgements), gave FLARE 9.0, agent 8.8, single 8.7. No conclusion changes: the conditions are close.

In every judgement of the second round, all three answers to the code review were credited with all seven defects.

### Hard tasks

| Task | Condition | Before: time, calls, result | After: time, calls, result |
|---|---|---|---|
| Puzzle (answer 4) | FLARE | 579 s and 603 s, 7 and 8 calls, correct | 144 s, 6 calls, correct |
| | Agent | failed after 746 s; 692 s, 9 calls, correct | 331 s, 9 calls, correct |
| | Single | 48 s and 37 s, 1 call, correct | 54 s, 1 call, correct |
| `nextRun` function | FLARE | 630 s and 600 s, 7 and 8 calls, 19/19 | 304 s, 14 calls, 19/19 |
| | Agent | 440 s, 7 calls, 19/19 | 350 s, 10 calls, 19/19 |
| | Single | 132 s, 2 calls, 19/19 | 131 s, 5 calls, 19/19 |

Tokens after: puzzle FLARE 14,166, agent 24,402, single 2,712; function FLARE 52,572, agent 31,804, single 15,647.

In both FLARE hard runs one model was dropped, and in both, recovery had another model write an answer the command had asked from a listed one. The run said so and was marked `degraded`. In the puzzle run two of the answers then came from the same model.

### Straggler rule on and off

Same three models and operations as above, `max:8000`, one run per task and arm, the two arms of a task run at the same time. One blind judge (`glm-5.4`), both answer orders.

| Task | On: time, calls, scores | Off: time, calls, scores | Dropped when on |
|---|---|---|---|
| Code review | 40.4 s, 4, 9 and 9 | 31.2 s, 4, 9 and 9 | none |
| Decision | 58.6 s, 4, 9 and 9 | 34.0 s, 4, 9 and 9 | `mimo` |
| Pre-mortem | 43.1 s, 4, 9 and 8 | 50.6 s, 4, 8 and 8 | `mimo` |
| Lamp puzzle | 159 s, 6, 9 and 10 | 265 s, 10, 10 and 10 | `mimo` |

- **Text tasks:** the mean was 47.4 s with the rule on and 38.6 s off. This does not show that the rule is slower: in the code review nothing was dropped, so both arms did the same and still differed by 9 s. The noise between runs is as large as the effect.
- **Puzzle:** the rule saved about 105 s in this one run. With it off, `mimo` failed with `upstream_quota_exhausted` after 246 s. In both arms `deepseek` answered in place of `kimi`, which the run reported.
- **Quality:** no difference can be detected with one run per task.
- **Tokens:** not compared. The counts of runs with a dropped model probably leave out what that model had spent.

### Other check

All 17 built-in examples ran once without a failed run (`scripts/run-examples.mjs`), in 3 to 64 s each. One dropped a slow model; one needed a recovery. This checks that they run, not how good the answers are.

## Limits

- **Two runs per text task and one per hard task** after (two before), each on a single day, one relay, one choice of models. The relay's speed changes between days: the agent pipeline, whose design did not change, went from 85 s to 93 s.
- **The before and after rounds are not a controlled experiment.** Agent and single use the same library, so they also run the new code.
- **The straggler rule was compared on against off only once per task** (above). That is too little to say whether dropping an answer costs quality, or how much time it saves.
- **The agent is one plausible design,** hand-written and not tuned. Its workers had no tools. A real coding agent can do things this comparison does not test.
- **`max:8000` and `mimo-v2.6-flash`** shape the hard tasks: the first triggers recovery, the second is often the slowest.
- **Judges are language models** and disagree by several points at times.
- **Token counts are relay estimates.**
- **Requests:** the second round used 198 of an allowed 200, which is why the hard tasks ran once.
