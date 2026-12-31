# FLARE examples, with real outputs

The 17 templates of `@flare/core/examples` ([source](../packages/core/src/examples/index.ts)),
each run live through the relay. The outputs below are real, trimmed where long
and otherwise unedited. They are one sample each: a rerun gives different text,
and sometimes a different result.

## Running them

````bash
npm run build:core
node scripts/run-examples.mjs --list                       # sends nothing
node --env-file=.env scripts/run-examples.mjs              # all, one after another
node --env-file=.env scripts/run-examples.mjs --only sql-query --models kimi-k3,qwen3.8-flash
````

`.env` holds `RELAY_API_KEY`. Behind an HTTP proxy add `--use-env-proxy`. The
script stops at the first rate limit. `--models` replaces every model of a
command, judges and summarisers included, with one concrete id.

## Overview

| Example | Category | Calls | Tokens | Seconds | Status |
|---|---|---|---|---|---|
| [Two reviewers, one report](#code-review) | Code | 3 of at most 3 | 2638 | 38 | ok |
| [Why is memory growing?](#bug-hypothesis) | Code | 4 of at most 4 | 2067 | 27.1 | ok |
| [Test cases nobody thought of](#test-cases) | Code | 3 of at most 3 | 4416 | 45.5 | ok |
| [Pick the best SQL query](#sql-query) | Code | 3 of at most 3 | 2156 | 29.9 | ok |
| [Pick the best explanation](#sorting-vote) | Decide | 3 of at most 3 | 624 | 9.1 | ok |
| [Get one recommendation](#datastore-decision) | Decide | 4 of at most 4 | 3450 | 42 | ok |
| [Balanced pros and cons](#pros-cons) | Decide | 3 of at most 3 | 1163 | 17.4 | ok |
| [Pre-mortem for a plan](#launch-premortem) | Decide | 4 of at most 4 | 4382 | 40.3 | ok |
| [Where do the answers disagree?](#remote-work-diff) | Check | 3 of at most 3 | 1442 | 28.6 | ok |
| [Cross-check some claims](#fact-cross-check) | Check | 3 of at most 3 | 1207 | 14 | ok |
| [Classify by majority](#ticket-majority) | Check | 2 of at most 3 | 141 | 4.1 | ok |
| [Ask three times, keep the best](#clock-hands-vote) | Check | 4 of at most 4 | 1197 | 19.3 | ok |
| [Check a translation](#translation-check) | Check | 3 of at most 3 | 2236 | 32.2 | ok |
| [Rewrite a reply in a better tone](#rewrite-tone) | Write | 1 of at most 1 | 243 | 6.9 | ok |
| [Explain for two audiences](#two-audiences) | Write | 1 of at most 1 | 839 | 13 | ok |
| [Brainstorm names](#naming-ideas) | Ideas | 2 of at most 2 | 1301 | 12.7 | ok |
| [Choose an outline, then expand it](#postmortem-draft) | Write | 4 of at most 4 | 3669 | 31 | ok |

Seconds are wall-clock time for the whole command, with its model calls running
in parallel and its operations after them. Tokens are what the relay reported.
Calls are streamed, and for a stream the relay can report its own estimate, which
is lower than a provider's count.

<a id="code-review"></a>

## Two reviewers, one report

`code-review` · Code. Two models review the same function, then one call merges their findings into a single list, most severe first.

````
{ flare model:auto:fast,auto:small max:4000 temp:0.3 system:`You are a careful code reviewer. Report only real problems, most severe first, each with what goes wrong and a fix. Be brief.` sum:auto:fast `Review this JavaScript function. It should return the total amount due after each customer's discount rate (0 to 1).

async function totalDue(orders, rates) {
  let total = 0;
  orders.forEach(async (order) => {
    const rate = await rates.lookup(order.customerId);
    total += order.amount - order.amount * rate || 0;
  });
  return total.toFixed(2);
}` }
````

**Run:** 3 calls, 2638 tokens, 38 s, status `ok`.
**Answered by:** model auto:fast → deepseek-v4.1-flash; model auto:small → glm-5.3-flash; sum auto:fast → deepseek-v4.1-flash.

````text
## Review summary

**1. Critical — `forEach` doesn't await async callbacks.** `totalDue` returns before any `rates.lookup` resolves, so it typically returns `"0.00"` or a partial total; rejected lookups also become unhandled promise rejections. Await the lookups with `Promise.all` + `map` (or a `for...of` loop if sequential is acceptable):

```js
async function totalDue(orders, rates) {
  const amounts = await Promise.all(
    orders.map(async (order) => {
      const rate = await rates.lookup(order.customerId);
      return order.amount * (1 - rate);
    })
  );
  return amounts.reduce((sum, a) => sum + a, 0).toFixed(2);
}
```

**2. `|| 0` binds to the whole expression, not the rate.** `order.amount - order.amount * rate || 0` parses as `(order.amount - order.amount * rate) || 0`. If `lookup` returns `undefined`, the expression is `NaN`, and `NaN || 0` adds **0** — silently dropping the order instead of charging the undiscounted amount. It also hides invalid rates. Validate the rate (`typeof rate === "number" && rate >= 0 && rate <= 1`, else throw), or default explicitly: `order.amount * (1 - (rate ?? 0))`.

**3. Return type / rounding.** `toFixed(2)` returns a string, which breaks callers doing arithmetic, and is subject to binary-float rounding surprises (e.g. `(355.445).toFixed(2)` → `"355.44"`). If a number is expected, return `Math.round(total * 100) / 100` (or work in integer cents) and format only at display time.
````

Look for: one merged list. It found the planted faults (`forEach` with an async callback, the precedence of `|| 0`, unhandled rejections, a string return).

<a id="bug-hypothesis"></a>

## Why is memory growing?

`bug-hypothesis` · Code. Three models propose a cause for a symptom, and a judge picks the most convincing diagnosis, returned unchanged.

````
{ flare model:auto:fast,auto:large,auto:small max:4000 temp:0.4 vote:auto:small `A Node.js service grows by about 200 MB a day until it is restarted, and its report endpoint never seems to be faster the second time. Name the most likely root cause, say how to confirm it, and show the fix. Under 150 words.

const cache = new Map();
app.get('/report', async (req, res) => {
  const key = { user: req.user.id, range: req.query.range };
  if (!cache.has(key)) cache.set(key, await buildReport(key));
  res.json(cache.get(key));
});` }
````

**Run:** 4 calls, 2067 tokens, 27.1 s, status `ok`.
**Answered by:** model auto:fast → deepseek-v4.1-flash; model auto:large → glm-5.3; model auto:small → glm-5.3-flash; vote auto:small → glm-5.3-flash.
**Judge picked:** answer 3.

````text
**Root cause:** `Map` keys compare by reference, not value. Every request creates a fresh `{ user, range }` object, so `cache.has()` never matches — each request misses, inserts a new entry, and nothing is ever evicted. One bug, both symptoms: 100% miss rate and unbounded growth (~200 MB/day).

**Confirm:** Log `cache.size` — it increments on every request, even identical repeat queries. A heap snapshot shows thousands of retained report objects, each keyed by a unique object.

**Fix:** Use a stable string key and a bounded cache:

```js
const { LRUCache } = require('lru-cache');
const cache = new LRUCache({ max: 500, ttl: 10 * 60_000 });

app.get('/report', async (req, res) => {
  const key = `${req.user.id}|${req.query.range}`;
  let report = cache.get(key);
  if (report === undefined) {
    report = await buildReport({ user: req.user.id, range: req.query.range });
    cache.set(key, report);
  }
  res.json(report);
});
```

String keys make hits possible; LRU + TTL caps memory even when keys are distinct.
````

The diagnosis is correct (an object used as a `Map` key never matches), and the prose stays under the 150 words asked for when the code is not counted.

<a id="test-cases"></a>

## Test cases nobody thought of

`test-cases` · Code. The same model lists test cases for a specification twice, and the two lists are consolidated without repeats.

````
{ flare model:auto:fast,auto:fast max:8000 temp:0.4 system:`Answer with a Markdown table: input, expected result, why. No preamble. At most 16 rows. Use only the stated rules; where they do not decide a case, write "unspecified".` sum:auto:fast `List the test cases most likely to find bugs in parsePrice(text).
Rules: it returns a whole number of cents; it accepts an optional leading $ and an optional comma as thousands separator; at most two decimal places; surrounding spaces are ignored; anything else, including a negative number, throws.` }
````

**Run:** 3 calls, 4416 tokens, 45.5 s, status `ok`.
**Answered by:** model auto:fast → deepseek-v4.1-flash; model auto:fast → deepseek-v4.1-flash; sum auto:fast → deepseek-v4.1-flash.

````text
| input | expected result | why |
|---|---|---|
| `$1,234.56` | `123456` | Valid: combines optional `$`, thousands comma, and two decimals. |
| `  $12.3  ` | `1230` | Surrounding spaces ignored; one decimal place padded to cents. |
| `1,234` | `123400` | Valid thousands comma with no decimals. |
| `0.01` | `1` | Smallest positive cents; catches scale/rounding bugs. |
| `12` | `1200` | Whole-dollar input must convert to cents. |
| `-1.00` | throws | Negative numbers explicitly throw. |
| `$-1.00` | throws | Negative after `$`; negatives explicitly throw. |
| `1.234` | throws | More than two decimal places. |
| `12.` | unspecified | Rules do not say whether a trailing decimal point is allowed. |
| `.50` | unspecified | Rules do not say whether a leading decimal point is allowed. |
| `1,23.45` | unspecified | Comma grouping/placement is not fully specified. |
| `1,234,567.89` | unspecified | Rules mention an optional comma, not multiple commas. |
| `$ 12.00` | throws | Internal space after `$` is not surrounding whitespace. |
| `12 34` | throws | Internal space is not allowed. |
| `1.2.3` | throws | Multiple decimal points are invalid. |
| `abc` | throws | Non-numeric text. |
````

A usable table that marks undecided cases instead of inventing rules. Check the comma and decimal-point rows yourself: samples differ on whether `1,23` throws or is unspecified. With `temp:0.8 max:4000` an earlier sample spent its whole budget thinking and came back empty, hence `max:8000` and a lower temperature.

<a id="sql-query"></a>

## Pick the best SQL query

`sql-query` · Code. Two models write a query against your schema, and a judge picks the one that answers the question correctly.

````
{ flare model:auto:fast,auto:large max:4000 temp:0.2 system:`Answer with one PostgreSQL query in a code block and at most two sentences about it.` vote:auto:small `Tables:
customers(id, name, country)
orders(id, customer_id, placed_at timestamptz, status)  -- status: paid, cancelled, refunded
order_items(order_id, quantity, unit_price_cents)

For each country, return the customer with the highest revenue from paid orders placed in 2025 (UTC). Keep ties. A country with no such orders must not appear. Columns: country, name, revenue_cents.` }
````

**Run:** 3 calls, 2156 tokens, 29.9 s, status `ok`.
**Answered by:** model auto:fast → deepseek-v4.1-flash; model auto:large → glm-5.3; vote auto:small → glm-5.3-flash.
**Judge picked:** answer 1.

````text
```sql
WITH customer_revenue AS (
    SELECT
        c.country,
        c.id AS customer_id,
        c.name,
        SUM(oi.quantity::bigint * oi.unit_price_cents) AS revenue_cents
    FROM customers c
    JOIN orders o ON o.customer_id = c.id
    JOIN order_items oi ON oi.order_id = o.id
    WHERE o.status = 'paid'
      AND o.placed_at >= TIMESTAMPTZ '2025-01-01 00:00:00+00'
      AND o.placed_at <  TIMESTAMPTZ '2026-01-01 00:00:00+00'
    GROUP BY c.country, c.id, c.name
),
ranked AS (
    SELECT
        country,
        name,
        revenue_cents,
```
[... trimmed]
````

Verified by running it on PostgreSQL 16 against a small data set with a tie, a year boundary, a cancelled order and a customer with no orders: the picked query and both candidates return the right rows. Before the sentence "A country with no such orders must not appear" was added, one run returned a query that listed such countries with 0, and the judge picked it.

<a id="sorting-vote"></a>

## Pick the best explanation

`sorting-vote` · Decide. Two models answer, a third picks one of the two answers, which is returned unchanged.

````
{ flare model:auto:fast,auto:large max:2000 vote:auto:thinking `Which sorting algorithm suits nearly sorted data, and why? Answer in three sentences.` }
````

**Run:** 3 calls, 624 tokens, 9.1 s, status `ok`.
**Answered by:** model auto:fast → deepseek-v4.1-flash; model auto:large → glm-5.3; vote auto:thinking → glm-5.3.
**Judge picked:** answer 2.

````text
Insertion sort is well suited to nearly sorted data because it is adaptive, running in O(n + k) time, where k is the number of inversions (pairs of elements out of order) in the input. When the data is almost sorted, k is very small, so the algorithm makes only a few shifts per element and approaches linear O(n) performance—often beating O(n log n) algorithms like quicksort or mergesort on such inputs. This same idea is exploited by modern hybrid algorithms such as Timsort, which detect and extend pre-sorted runs to achieve near-linear time on partially ordered real-world data.
````

Correct and within three sentences.

<a id="datastore-decision"></a>

## Get one recommendation

`datastore-decision` · Decide. Three models recommend an option for your constraints and a judge picks one. With strict, a failed judge is an error rather than a silent first answer.

````
{ flare model:auto:fast,auto:large,auto:small max:4000 temp:0.4 vote:auto:fast strict `We are two developers building a booking system for one physiotherapy clinic: about 300 bookings a day, no double bookings allowed, one small virtual server, nightly backups, and no one to run a database cluster. Should we use SQLite, PostgreSQL or MongoDB? Recommend exactly one, give the three reasons that matter for these constraints, and name the one thing that would change your answer. Under 180 words.` }
````

**Run:** 4 calls, 3450 tokens, 42 s, status `ok`.
**Answered by:** model auto:fast → deepseek-v4.1-flash; model auto:large → glm-5.3; model auto:small → glm-5.3-flash; vote auto:fast → deepseek-v4.1-flash.
**Judge picked:** answer 2.

````text
**Recommendation: SQLite.**

1. **Your write load is trivial.** ~300 bookings/day is a few writes per minute. In WAL mode, SQLite serves concurrent readers while serializing writes — zero contention at this scale, with headroom thousands of times beyond it.

2. **Double bookings are enforced by the database itself.** Full ACID transactions, UNIQUE constraints, and foreign keys mean "one booking per slot" is a schema-level guarantee, not racy application logic.

3. **Operations match your team.** No server process, no users, no connection config. The database is one file; nightly backup is one command (`.backup`). Two devs with no DBA is exactly SQLite's design target. (MongoDB fails here: extra ops burden, and your data is relational.)

**The one thing that would change my answer:** a second machine writing to the database. SQLite assumes all writes come from one host — the day you deploy a second app server for availability, or an integration needs direct write access from elsewhere, migrate to PostgreSQL. Same relational guarantees, built for networked clients. Until then, it's added complexity you'd be paying for without needing.
````

Sensible for the stated constraints, and within the word limit. It is one opinion picked by another model, not a count of votes.

<a id="pros-cons"></a>

## Balanced pros and cons

`pros-cons` · Decide. Two models weigh a choice and one call merges both views into short For and Against lists.

````
{ flare model:auto:fast,auto:small max:4000 temp:0.6 system:`Answer with two short lists, For and Against, of at most four points each, then one sentence that starts with "Verdict:". Plain words, no filler.` sum:auto:fast `A team of six ships a web app, a mobile app and a shared API from three separate repositories. Changes to the API often break one of the apps a week later. Should they merge the three into one monorepo?` }
````

**Run:** 3 calls, 1163 tokens, 17.4 s, status `ok`.
**Answered by:** model auto:fast → deepseek-v4.1-flash; model auto:small → glm-5.3-flash; sum auto:fast → deepseek-v4.1-flash.

````text
**For:**
- Six people is small, so one pull request can change the API and both apps together.
- One CI run over all three codebases surfaces breaks early.
- Shared types and API clients sit next to the API, making drift visible in review.
- Shared versioning, standards, and cross-repo refactors get simpler.

**Against:**
- A monorepo won’t fix missing contract tests; it only makes breaks visible sooner.
- Mobile app-store releases prevent atomic API and mobile deploys; old installed versions can still break.
- Mixed tech stacks make one CI pipeline slower and harder to maintain.
- Ownership, release cadence, and access control can blur, and splitting later is painful.

Verdict: Merge only if cross-repo changes are frequent, and add API contract tests and versioning first; the monorepo will surface breaks earlier, not prevent them.
````

Balanced, and the verdict is conditional rather than a flat yes or no.

<a id="launch-premortem"></a>

## Pre-mortem for a plan

`launch-premortem` · Decide. Three independent attempts imagine that the plan failed and say why. The summary ranks the risks and pairs each with a cheap check.

````
{ flare model:auto:fast,auto:fast,auto:fast max:4000 temp:1 system:`Give at most five risks, ranked by likelihood times damage. For each: one line on what goes wrong and one line with a check that costs less than a day. Do not invent facts about the plan.` sum:auto:fast `It is three months from now and this launch failed. Why? Plan: on a Friday we email all 40,000 users that the free tier ends in two weeks, switch billing to a new payment provider the same day, and have one engineer on call over the weekend.` }
````

**Run:** 4 calls, 4382 tokens, 40.3 s, status `ok`.
**Answered by:** model auto:fast → deepseek-v4.1-flash; model auto:fast → deepseek-v4.1-flash; model auto:fast → deepseek-v4.1-flash; sum auto:fast → deepseek-v4.1-flash.

````text
Ranked by likelihood × damage, highest first:

1. **What goes wrong:** The same-day billing-provider switch breaks charging/checkout for some or all users, and the 40,000-user email exposes it immediately.  
   **Check (<1 day):** Run a staging cutover with representative accounts and verify charge, refund, webhook, and rollback paths with explicit sign-off.

2. **What goes wrong:** Migration/reconciliation gaps between old and new providers leave wrong plan/status, missed cancellations, failed renewals, or duplicate/double charges.  
   **Check (<1 day):** Reconcile a sample of account counts/statuses across both providers and test migration plus rollback in staging.

3. **What goes wrong:** The Friday mass email to 40,000 users with a two-week deadline triggers deliverability/spam filtering or a reply/support spike that overwhelms the weekend.  
   **Check (<1 day):** Seed-test major mailbox providers, inspect bounce/complaint rates, and estimate reply/contact volume from prior comparable sends.

4. **What goes wrong:** The single weekend on-call engineer lacks an escalation path, runbook, provider admin access, or rollback authority for billing incidents.  
   **Check (<1 day):** Review the runbook, escalation contacts, provider access, and rollback authority; run a Friday-night paging/escalation tabletop.

5. **What goes wrong:** Free-tier expiry after two weeks hits nonpaying users through an untested account-state path, causing lockout or failed-payment confusion.  
   **Check (<1 day):** Test expiry, failed-payment, and reactivation states on sample accounts and verify reminder/grace handling is defined.
````

Good risks, each with a check. All three attempts come from the same model, so they overlap.

<a id="remote-work-diff"></a>

## Where do the answers disagree?

`remote-work-diff` · Check. Ask two models the same question and get the differences between their answers.

````
{ flare model:auto:fast,auto:small max:3000 system:`Be concrete and brief. When comparing answers, report only differences of substance, at most five, and ignore wording and layout.` diff:auto:fast `What are the three most important trade-offs of remote work for a five-person software team?` }
````

**Run:** 3 calls, 1442 tokens, 28.6 s, status `ok`.
**Answered by:** model auto:fast → deepseek-v4.1-flash; model auto:small → glm-5.3-flash; diff auto:fast → deepseek-v4.1-flash.

````text
Both responses cover the same broad themes but differ in grouping and emphasis:

1. **Grouping of trade-offs:** Response 1 separates hiring/retention from onboarding/mentorship and separates overhead/interruptions from trust/cohesion. Response 2 bundles talent pool with coordination and bundles costs with cohesion/mentorship.

2. **Benefits emphasized:** Response 1 highlights autonomy, schedule flexibility, and retention. Response 2 emphasizes deep focus and does not mention retention or schedule autonomy.

3. **Five-person specificity:** Response 2 explicitly says a five-person team feels time-zone coordination pain less than a large team but not zero, and quantifies disengagement as 20% capacity loss. Response 1 does not quantify small-team impact.

4. **Mitigations:** Response 1 is more operational: guaranteed overlap hours, issue hygiene, documented decisions, clear ownership, and occasional in-person time. Response 2 is more general: deliberate rituals, shared docs, and pairing.

5. **Cohesion framing:** Response 1 frames the third trade-off around trust and social glue plus fewer interruptions. Response 2 frames it around cohesion, mentorship, informal knowledge transfer, and commute/office savings.
````

Useful as a map of the two answers. The model still reports differences of framing despite being asked for substance only.

<a id="fact-cross-check"></a>

## Cross-check some claims

`fact-cross-check` · Check. Two models judge the same claims independently, and the comparison shows where they agree and where to look it up yourself.

````
{ flare model:auto:fast,auto:large max:4000 temp:0 system:`Be exact; say "Unsure" rather than guess. When comparing answers, reply with only a table (claim, first verdict, second verdict) and then one line naming the claims to check yourself because the verdicts differ or either is Unsure, or "none". Say nothing about wording or detail.` diff:auto:fast `For each claim write True, False or Unsure with one short reason.
1. The summit of Mount Everest is the point on Earth farthest from the centre of the planet.
2. The Sahara is the largest desert on Earth.
3. Venus is hotter on average than Mercury.
4. Humans use only about ten percent of their brains.
5. Water boils below 100 degrees Celsius on a high mountain.` }
````

**Run:** 3 calls, 1207 tokens, 14 s, status `ok`.
**Answered by:** model auto:fast → deepseek-v4.1-flash; model auto:large → glm-5.3; diff auto:fast → deepseek-v4.1-flash.

````text
| Claim | First verdict | Second verdict |
|---|---|---|
| 1. Everest farthest from Earth’s centre | False | False |
| 2. Sahara largest desert | False | False |
| 3. Venus hotter than Mercury | True | True |
| 4. Humans use 10% of brains | False | False |
| 5. Water boils below 100°C on high mountain | True | True |

none
````

All five verdicts are correct. Agreement between two models is not proof. An earlier wording of the system prompt produced a long comparison of writing style; asking for "only a table" fixed it.

<a id="ticket-majority"></a>

## Classify by majority

`ticket-majority` · Check. Three samples give a one-word label, and the label most of them give wins without a judge. It stops as soon as two agree.

````
{ flare model:auto:fast,auto:fast,auto:fast max:2000 temp:0.2 system:`Reply with one word only: billing, bug, feature or other.` majority `Classify this support ticket: "I was charged twice for March and the invoice page shows only one payment."` }
````

Result:

````
billing
````

Two of the three samples had answered `billing`, so the third was cancelled.

<a id="clock-hands-vote"></a>

## Ask three times, keep the best

`clock-hands-vote` · Check. The same model is sampled three times on a puzzle that is easy to get wrong, and a judge picks one answer. Repeated ids are asked again.

````
{ flare model:auto,auto,auto max:4000 temp:0.9 vote:auto:small strict `How many times do the hour hand and the minute hand of a clock point in exactly the same direction during a 24 hour day, counting the period from 00:00 up to but not including 24:00? Give the number first, then at most three sentences of proof.` }
````

**Run:** 4 calls, 1197 tokens, 19.3 s, status `ok`.
**Answered by:** model auto → deepseek-v4.1-flash; model auto → deepseek-v4.1-flash; model auto → deepseek-v4.1-flash; vote auto:small → glm-5.3-flash.
**Judge picked:** answer 3.

````text
22. The minute hand gains on the hour hand at 330° per hour, so they coincide every \(12/11\) hours. In the interval \(0 \le t < 24\), these times are \(t=12k/11\) for \(k=0,1,\dots,21\), giving 22 occurrences; \(k=22\) is exactly 24:00 and excluded.
````

22 is correct. The model wrote LaTeX, which the editor does not typeset.

<a id="translation-check"></a>

## Check a translation

`translation-check` · Check. Two models look for mistakes in a draft translation, and a judge picks the more accurate correction.

````
{ flare model:auto:fast,auto:large max:4000 temp:0.2 system:`List only errors that change the meaning, then give a corrected translation.` vote:auto:small `Check this translation from German.

Original: Bitte geben Sie uns bis spätestens Freitag Bescheid. Andernfalls gehen wir davon aus, dass Sie mit der Preisanpassung um 4,5 % ab dem 1. März nicht einverstanden sind, und der Vertrag endet zum Quartalsende.

Draft: Please let us know on Friday. Otherwise we assume that you agree with the price adjustment to 4.5 % until March 1, and the contract ends at the end of the quarter.` }
````

**Run:** 3 calls, 2236 tokens, 32.2 s, status `ok`.
**Answered by:** model auto:fast → deepseek-v4.1-flash; model auto:large → glm-5.3; vote auto:small → glm-5.3-flash.
**Judge picked:** answer 2.

````text
**Errors that change the meaning:**

1. **"bis spätestens Freitag" → "on Friday"** – The German sets a deadline ("by Friday at the latest"), not a specific day on which to respond.

2. **"nicht einverstanden sind" → "you agree"** – The negation is dropped. The German says the customer is *not* in agreement; the draft states the opposite.

3. **"um 4,5 %" → "to 4.5%"** – "um" indicates the size of the change ("by 4.5%"), not a target price ("to 4.5%").

4. **"ab dem 1. März" → "until March 1"** – "ab" means "from / as of" (the adjustment takes effect on March 1), not "until."

**Corrected translation:**

> Please let us know by Friday at the latest. Otherwise, we will assume that you do not agree to the 4.5% price adjustment effective March 1, and the contract will end at the end of the quarter.
````

All four meaning errors found (deadline, lost negation, "to" for "by", "until" for "from") and no false alarm.

<a id="rewrite-tone"></a>

## Rewrite a reply in a better tone

`rewrite-tone` · Write. Turn a curt support reply into a warm, clear one without changing what it promises.

````
{ flare model:auto:fast max:2000 temp:0.7 system:`Rewrite this support reply for a frustrated customer. Open by acknowledging the frustration, give the next step, offer help with it. Never say or imply they should have known. No new promises, under 90 words. Answer with the message only.` `As already stated, the export fails because your file has over 50,000 rows. That is documented. Split it up. We might add support for bigger files at some point, can't say when.` }
````

**Run:** 1 call, 243 tokens, 6.9 s, status `ok`.
**Answered by:** model auto:fast → deepseek-v4.1-flash.

````text
I understand this is frustrating, especially when you’re trying to get the export done. The export is failing because the file has more than 50,000 rows. The next step is to split it into smaller files of 50,000 rows or fewer and export each one. I can help you plan the split or walk through it—just tell me the row count and how you’d like to divide it.
````

Keeps the promises unchanged. "I can help you plan the split" is a small new offer; read before sending.

<a id="two-audiences"></a>

## Explain for two audiences

`two-audiences` · Write. One question, answered once for a newcomer and once for an engineer.

````
{ flare max:2500 temp:0.6 `Explain what a database index is, twice. First under the heading "For a new colleague in sales": at most 70 words, one everyday comparison, no jargon. Then under "For a backend engineer": at most 120 words, covering the data structure, the write cost and when the planner ignores the index.` }
````

**Run:** 1 call, 839 tokens, 13 s, status `ok`.
**Answered by:** model auto → deepseek-v4.1-flash.

````text
**For a new colleague in sales**

An index is like the alphabetical tabs in a contact book: instead of reading every page to find one name, you jump close to it. In a database, it helps the system find the information you want much faster. It doesn’t change the information; it just adds a shortcut. More shortcuts mean slower changes.

**For a backend engineer**

An index is an auxiliary access path, usually a B+ tree keyed by one or more columns; hash indexes support equality only. It lets the executor locate matching rows without scanning the whole table, at the cost of maintaining the structure on INSERT/UPDATE/DELETE and extra storage/WAL. The planner ignores it when a sequential scan is cheaper—small tables, low selectivity, or most rows match—or when the predicate is not sargable (function/cast on the indexed column, leading-wildcard LIKE), and sometimes with stale statistics, poor correlation, or cost estimates favoring another plan.
````

One call, both registers, within the word limits.

<a id="naming-ideas"></a>

## Brainstorm names

`naming-ideas` · Ideas. Two brainstorms at a high temperature, shown side by side and unedited, with no extra call to combine them.

````
{ flare model:auto:fast,auto:fast max:3000 temp:1.3 comb `Suggest six names for a command-line tool that finds and deletes stale git branches safely. One line each: the name, then why it works in under ten words. Lowercase, at most eight letters, easy to type, nothing that sounds destructive.` }
````

**Run:** 2 calls, 1301 tokens, 12.7 s, status `ok`.
**Answered by:** model auto:fast → deepseek-v4.1-flash; model auto:fast → deepseek-v4.1-flash.

````text
Combined responses from multiple models:

tidy — Familiar word for orderly cleanup without force.
tend — Gentle upkeep metaphor, no destruction implied.
sift — Suggests filtering first, not blunt deletion.
groom — Careful caretaking image, not a destructive one.
sprig — Small branch metaphor; gentle and memorable.
keeper — Suggests safeguarding repos while tidying branches.

---

safetwig — signals safety and branches in one short word
tidygit — says tidy git; clear, safe, easy to type
oldtwig — gentle stale-branch image; short and easy
branchly — friendly branch focus; soft sound and simple spelling
perch — branch rest image; calm, short, easy
leaf — branch-end image; soft, short, harmless
````

No judge, no summary: you see both lists, from two samples of one model.

<a id="postmortem-draft"></a>

## Choose an outline, then expand it

`postmortem-draft` · Write. A chain: two outlines are written, a judge picks one, and that outline is expanded into a draft.

````
{ flare model:auto:fast,auto:fast max:4000 temp:0.8 system:`Write for engineers: blameless and concrete, at most 450 words. Mark every fact you were not given as TODO. When expanding an outline, write each section in full sentences and give the action items as a table.` vote:auto:fast exp:auto:fast `Outline a postmortem, as section headings with one short line each, for this incident: our public API was down for 47 minutes on a Sunday because a TLS certificate expired; renewal had been automated, but the job had been failing for three weeks and its alerts went to a channel nobody reads.` }
````

**Run:** 4 calls, 3669 tokens, 31 s, status `ok`.
**Answered by:** model auto:fast → deepseek-v4.1-flash; model auto:fast → deepseek-v4.1-flash; vote auto:fast → deepseek-v4.1-flash; exp auto:fast → deepseek-v4.1-flash.
**Judge picked:** answer 1.

````text
# Postmortem: Public API outage — expired TLS certificate

**Status:** draft · **Severity:** TODO · **Incident date:** Sunday, TODO · **Duration:** 47 minutes

## Summary
On Sunday, TODO date, the public API was unavailable for 47 minutes because its TLS certificate expired. Renewal had been automated, but the renewal job had been failing for three weeks, and its failure alerts were routed to a channel nobody reads. This is a blameless review; the goal is to fix the system conditions that allowed two independent failures to go unnoticed.

## Impact
TODO: number of customers and requests affected, peak error rate, SLA or credit exposure, and explicit confirmation that no data was lost or exposed. State whether the failure was total or partial (for example, TLS handshake failures only on the public endpoint).

## Timeline
TODO timestamps for each event: certificate issuance and expiry date; first failed renewal run (approximately three weeks before the incident); certificate expiry and first failed TLS handshake; detection; start of emergency reissue; and confirmed recovery (47 minutes end to end). Include who did what at each step.

## Detection
TODO: state whether an alert fired, a customer reported the outage, or an engineer noticed it, and record the resulting time-to-detect. Note that no alert reached a reader during the three-week failure window.

## Root cause
Two independent failures combined. First, the renewal job had been failing for three weeks; the underlying failure cause is TODO. Second, the job's failure alerts were routed to a channel with no active readers; the routing decision and its date are TODO. Either failure alone would have prevented the outage.

## Contributing factors
[... trimmed]
````

Unknown facts are marked TODO. It ran a little over the 450 words asked for and added items of its own, such as a dead-man's switch that was never mentioned.

## Several commands, and asking the panel only when needed

These are `advancedExamples` of `@flare/core`. The visual editor does not draw
them; run them with the library (`executeFlareDocument`).

<a id="facts-then-summary"></a>

### Sections that build on each other

The first two commands run in parallel; the third uses both results. Run the text with executeFlareDocument or the backend /process-text.

````
## Risks
{ flare let:risks model:auto:fast max:2000 `List three risks of moving a small team to a four-day week. One line each.` }

## Benefits
{ flare let:benefits model:auto:fast max:2000 `List three benefits of moving a small team to a four-day week. One line each.` }

## Recommendation
{ flare model:auto:fast max:2000 `In two sentences, should the team try it for a quarter?

Risks:
{$risks}

Benefits:
{$benefits}` }
````

Run live: 3 calls, 365 tokens, 4.5 s. The recommendation read:

> Yes—try it for a quarter as a time-boxed pilot, but only with explicit guardrails: reduce scope to fit four days, designate coverage for customer responses and handoffs, and track burnout, retention, productivity, and response times. Treat it as a reversible experiment with clear success criteria and a decision point at quarter’s end.

<a id="ask-the-panel-if-unsure"></a>

### Ask the panel only when needed

One fast model answers and a second checks the answer. The three listed models are asked only when the check says no.

````
{ flare first:auto:fast check:auto:small model:auto:large,auto:small,auto:fast max:4000 vote:auto:small `A bat and a ball cost 1.10 together. The bat costs 1.00 more than the ball. What does the ball cost? Give the amount and one line of working.` }
````

Run live: 2 calls of at most 6, 242 tokens, 3.8 s. The check passed the first answer:

````
The ball costs **$0.05**.
Working: If the ball is \(x\), the bat is \(x + 1.00\), so \(2x + 1.00 = 1.10 \Rightarrow x = 0.05\).
````

## Across model families

Three examples with a checkable answer, run once per concrete model. That model
answered and also judged, so this compares whole pipelines, not judges.

| Model | Example | Result | Calls | Tokens | Seconds |
|---|---|---|---|---|---|
| `glm-5.3` | translation-check | 4 of 4 errors | 3 | 3133 | 45.1 |
| `glm-5.3` | sql-query | correct when executed | 3 | 3856 | 65.7 |
| `glm-5.3` | clock-hands-vote | 22, correct | 4 | 1469 | 18.6 |
| `deepseek-v4.1-flash` | translation-check | 4 of 4 errors | 3 | 1558 | 10.2 |
| `deepseek-v4.1-flash` | sql-query | correct when executed | 3 | 2037 | 16.9 |
| `deepseek-v4.1-flash` | clock-hands-vote | 22, correct | 4 | 1459 | 16.3 |
| `kimi-k3` | translation-check | 4 of 4 errors | 3 | 4250 | 16.7 |
| `kimi-k3` | sql-query | correct when executed | 3 | 6392 | 34.5 |
| `kimi-k3` | clock-hands-vote | 22, correct | 4 | 4275 | 17.4 |
| `qwen3.8-flash` | translation-check | 4 of 4 errors | 3 | 3583 | 23.6 |
| `qwen3.8-flash` | sql-query | correct when executed | 3 | 5433 | 32.4 |
| `qwen3.8-flash` | clock-hands-vote | 22, correct | 4 | 5683 | 29 |

What this does and does not show:

- All four families (GLM, DeepSeek, Kimi, Qwen) answered all three tasks
  correctly. These tasks do not separate them on quality.
- They differ in cost and time, and no single run per cell ranks them.
- One run per cell is an observation, not a benchmark.

## Reliability seen while making these

Model calls of the runs on this page (the examples and the comparison):

| Asked for | Answered | Failed |
|---|---|---|
| `auto` and `auto:fast` | 32 | 0 |
| `auto:small` | 9 | 0 |
| `auto:large` | 6 | 0 |
| `auto:thinking` | 1 | 0 |
| concrete ids (comparison) | 40 | 0 |

- **Streaming matters.** The relay's gateway answers 502 when a request has sent
  nothing for about 30 s. An earlier version of the engine did not stream, and
  slower reasoning models often failed that way after three attempts. The engine
  now streams every call; answers that took over a minute arrived complete.
- **Empty answers.** Reasoning models spend `max:` on thinking first. Give
  several thousand, or leave `max:` out. The judge of `vote` gets no `max`, so it
  has the relay's default, which a long deliberation can use up. The run then
  keeps the first answer and is `degraded`, or fails under `strict`. That
  happened repeatedly with `vote:auto:small` judging long answers, so the two
  examples with the longest candidates judge with `auto:fast`.
