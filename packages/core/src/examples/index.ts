/**
 * Example commands shown to users. Each `command` is one valid FLARE command
 * (a test parses them all and bounds their calls).
 *
 * They name routing aliases only, never a concrete model, so they stay valid as
 * the relay's catalogue changes. Run them with `scripts/run-examples.mjs`;
 * `docs/EXAMPLES.md` shows real outputs.
 */
export interface FlareExample {
  /** Unique, kebab-case. */
  id: string;
  title: string;
  category: string;
  description: string;
  command: string;
}

const lines = (...parts: string[]) => parts.join('\n');

export const examples: readonly FlareExample[] = [
  {
    id: 'code-review',
    title: 'Two reviewers, one report',
    category: 'Code',
    description:
      'Two models review the same function, then one call merges their findings into a single list, most severe first.',
    command: lines(
      '{ flare model:auto:fast,auto:small max:4000 temp:0.3 system:`You are a careful code reviewer. Report only real problems, most severe first, each with what goes wrong and a fix. Be brief.` sum:auto:fast `Review this JavaScript function. It should return the total amount due after each customer\'s discount rate (0 to 1).',
      '',
      'async function totalDue(orders, rates) {',
      '  let total = 0;',
      '  orders.forEach(async (order) => {',
      '    const rate = await rates.lookup(order.customerId);',
      '    total += order.amount - order.amount * rate || 0;',
      '  });',
      '  return total.toFixed(2);',
      '}` }'
    ),
  },
  {
    id: 'bug-hypothesis',
    title: 'Why is memory growing?',
    category: 'Code',
    description:
      'Three models propose a cause for a symptom, and a judge picks the most convincing diagnosis, returned unchanged.',
    command: lines(
      '{ flare model:auto:fast,auto:large,auto:small max:4000 temp:0.4 vote:auto:small `A Node.js service grows by about 200 MB a day until it is restarted, and its report endpoint never seems to be faster the second time. Name the most likely root cause, say how to confirm it, and show the fix. Under 150 words.',
      '',
      'const cache = new Map();',
      "app.get('/report', async (req, res) => {",
      '  const key = { user: req.user.id, range: req.query.range };',
      '  if (!cache.has(key)) cache.set(key, await buildReport(key));',
      '  res.json(cache.get(key));',
      '});` }'
    ),
  },
  {
    id: 'test-cases',
    title: 'Test cases nobody thought of',
    category: 'Code',
    description:
      'The same model lists test cases for a specification twice, and the two lists are consolidated without repeats.',
    command: lines(
      '{ flare model:auto:fast,auto:fast max:8000 temp:0.4 system:`Answer with a Markdown table: input, expected result, why. No preamble. At most 16 rows. Use only the stated rules; where they do not decide a case, write "unspecified".` sum:auto:fast `List the test cases most likely to find bugs in parsePrice(text).',
      'Rules: it returns a whole number of cents; it accepts an optional leading $ and an optional comma as thousands separator; at most two decimal places; surrounding spaces are ignored; anything else, including a negative number, throws.` }'
    ),
  },
  {
    id: 'sql-query',
    title: 'Pick the best SQL query',
    category: 'Code',
    description:
      'Two models write a query against your schema, and a judge picks the one that answers the question correctly.',
    command: lines(
      '{ flare model:auto:fast,auto:large max:4000 temp:0.2 system:`Answer with one PostgreSQL query in a code block and at most two sentences about it.` vote:auto:small `Tables:',
      'customers(id, name, country)',
      'orders(id, customer_id, placed_at timestamptz, status)  -- status: paid, cancelled, refunded',
      'order_items(order_id, quantity, unit_price_cents)',
      '',
      'For each country, return the customer with the highest revenue from paid orders placed in 2025 (UTC). Keep ties. A country with no such orders must not appear. Columns: country, name, revenue_cents.` }'
    ),
  },
  {
    id: 'sorting-vote',
    title: 'Pick the best explanation',
    category: 'Decide',
    description: 'Two models answer, a third picks one of the two answers, which is returned unchanged.',
    command:
      '{ flare model:auto:fast,auto:large max:2000 vote:auto:thinking `Which sorting algorithm suits nearly sorted data, and why? Answer in three sentences.` }',
  },
  {
    id: 'datastore-decision',
    title: 'Get one recommendation',
    category: 'Decide',
    description:
      'Three models recommend an option for your constraints and a judge picks one. With strict, a failed judge is an error rather than a silent first answer.',
    command:
      '{ flare model:auto:fast,auto:large,auto:small max:4000 temp:0.4 vote:auto:fast strict `We are two developers building a booking system for one physiotherapy clinic: about 300 bookings a day, no double bookings allowed, one small virtual server, nightly backups, and no one to run a database cluster. Should we use SQLite, PostgreSQL or MongoDB? Recommend exactly one, give the three reasons that matter for these constraints, and name the one thing that would change your answer. Under 180 words.` }',
  },
  {
    id: 'pros-cons',
    title: 'Balanced pros and cons',
    category: 'Decide',
    description: 'Two models weigh a choice and one call merges both views into short For and Against lists.',
    command:
      '{ flare model:auto:fast,auto:small max:4000 temp:0.6 system:`Answer with two short lists, For and Against, of at most four points each, then one sentence that starts with "Verdict:". Plain words, no filler.` sum:auto:fast `A team of six ships a web app, a mobile app and a shared API from three separate repositories. Changes to the API often break one of the apps a week later. Should they merge the three into one monorepo?` }',
  },
  {
    id: 'launch-premortem',
    title: 'Pre-mortem for a plan',
    category: 'Decide',
    description:
      'Three independent attempts imagine that the plan failed and say why. The summary ranks the risks and pairs each with a cheap check.',
    command:
      '{ flare model:auto:fast,auto:fast,auto:fast max:4000 temp:1 system:`Give at most five risks, ranked by likelihood times damage. For each: one line on what goes wrong and one line with a check that costs less than a day. Do not invent facts about the plan.` sum:auto:fast `It is three months from now and this launch failed. Why? Plan: on a Friday we email all 40,000 users that the free tier ends in two weeks, switch billing to a new payment provider the same day, and have one engineer on call over the weekend.` }',
  },
  {
    id: 'remote-work-diff',
    title: 'Where do the answers disagree?',
    category: 'Check',
    description: 'Ask two models the same question and get the differences between their answers.',
    command:
      '{ flare model:auto:fast,auto:small max:3000 system:`Be concrete and brief. When comparing answers, report only differences of substance, at most five, and ignore wording and layout.` diff:auto:fast `What are the three most important trade-offs of remote work for a five-person software team?` }',
  },
  {
    id: 'fact-cross-check',
    title: 'Cross-check some claims',
    category: 'Check',
    description:
      'Two models judge the same claims independently, and the comparison shows where they agree and where to look it up yourself.',
    command: lines(
      '{ flare model:auto:fast,auto:large max:4000 temp:0 system:`Be exact; say "Unsure" rather than guess. When comparing answers, reply with only a table (claim, first verdict, second verdict) and then one line naming the claims to check yourself because the verdicts differ or either is Unsure, or "none". Say nothing about wording or detail.` diff:auto:fast `For each claim write True, False or Unsure with one short reason.',
      '1. The summit of Mount Everest is the point on Earth farthest from the centre of the planet.',
      '2. The Sahara is the largest desert on Earth.',
      '3. Venus is hotter on average than Mercury.',
      '4. Humans use only about ten percent of their brains.',
      '5. Water boils below 100 degrees Celsius on a high mountain.` }'
    ),
  },
  {
    id: 'ticket-majority',
    title: 'Classify by majority',
    category: 'Check',
    description:
      'Three samples give a one-word label, and the label most of them give wins without a judge. It stops as soon as two agree.',
    command:
      '{ flare model:auto:fast,auto:fast,auto:fast max:2000 temp:0.2 system:`Reply with one word only: billing, bug, feature or other.` majority `Classify this support ticket: "I was charged twice for March and the invoice page shows only one payment."` }',
  },
  {
    id: 'clock-hands-vote',
    title: 'Ask three times, keep the best',
    category: 'Check',
    description:
      'The same model is sampled three times on a puzzle that is easy to get wrong, and a judge picks one answer. Repeated ids are asked again.',
    command:
      '{ flare model:auto,auto,auto max:4000 temp:0.9 vote:auto:small strict `How many times do the hour hand and the minute hand of a clock point in exactly the same direction during a 24 hour day, counting the period from 00:00 up to but not including 24:00? Give the number first, then at most three sentences of proof.` }',
  },
  {
    id: 'translation-check',
    title: 'Check a translation',
    category: 'Check',
    description:
      'Two models look for mistakes in a draft translation, and a judge picks the more accurate correction.',
    command: lines(
      '{ flare model:auto:fast,auto:large max:4000 temp:0.2 system:`List only errors that change the meaning, then give a corrected translation.` vote:auto:small `Check this translation from German.',
      '',
      'Original: Bitte geben Sie uns bis spätestens Freitag Bescheid. Andernfalls gehen wir davon aus, dass Sie mit der Preisanpassung um 4,5 % ab dem 1. März nicht einverstanden sind, und der Vertrag endet zum Quartalsende.',
      '',
      'Draft: Please let us know on Friday. Otherwise we assume that you agree with the price adjustment to 4.5 % until March 1, and the contract ends at the end of the quarter.` }'
    ),
  },
  {
    id: 'rewrite-tone',
    title: 'Rewrite a reply in a better tone',
    category: 'Write',
    description: 'Turn a curt support reply into a warm, clear one without changing what it promises.',
    command:
      '{ flare model:auto:fast max:2000 temp:0.7 system:`Rewrite this support reply for a frustrated customer. Open by acknowledging the frustration, give the next step, offer help with it. Never say or imply they should have known. No new promises, under 90 words. Answer with the message only.` `As already stated, the export fails because your file has over 50,000 rows. That is documented. Split it up. We might add support for bigger files at some point, can\'t say when.` }',
  },
  {
    id: 'two-audiences',
    title: 'Explain for two audiences',
    category: 'Write',
    description: 'One question, answered once for a newcomer and once for an engineer.',
    command:
      '{ flare max:2500 temp:0.6 `Explain what a database index is, twice. First under the heading "For a new colleague in sales": at most 70 words, one everyday comparison, no jargon. Then under "For a backend engineer": at most 120 words, covering the data structure, the write cost and when the planner ignores the index.` }',
  },
  {
    id: 'naming-ideas',
    title: 'Brainstorm names',
    category: 'Ideas',
    description:
      'Two brainstorms at a high temperature, shown side by side and unedited, with no extra call to combine them.',
    command:
      '{ flare model:auto:fast,auto:fast max:3000 temp:1.3 comb `Suggest six names for a command-line tool that finds and deletes stale git branches safely. One line each: the name, then why it works in under ten words. Lowercase, at most eight letters, easy to type, nothing that sounds destructive.` }',
  },
  {
    id: 'postmortem-draft',
    title: 'Choose an outline, then expand it',
    category: 'Write',
    description:
      'A chain: two outlines are written, a judge picks one, and that outline is expanded into a draft.',
    command:
      '{ flare model:auto:fast,auto:fast max:4000 temp:0.8 system:`Write for engineers: blameless and concrete, at most 450 words. Mark every fact you were not given as TODO. When expanding an outline, write each section in full sentences and give the action items as a table.` vote:auto:fast exp:auto:fast `Outline a postmortem, as section headings with one short line each, for this incident: our public API was down for 47 minutes on a Sunday because a TLS certificate expired; renewal had been automated, but the job had been failing for three weeks and its alerts went to a channel nobody reads.` }',
  },
];

/** Documents of several commands, and commands the visual editor cannot draw yet. */
export const advancedExamples: readonly (Omit<FlareExample, 'command'> & { text: string })[] = [
  {
    id: 'facts-then-summary',
    title: 'Sections that build on each other',
    category: 'Write',
    description:
      'The first two commands run in parallel; the third uses both results. Run the text with executeFlareDocument or the backend /process-text.',
    text: lines(
      '## Risks',
      '{ flare let:risks model:auto:fast max:2000 `List three risks of moving a small team to a four-day week. One line each.` }',
      '',
      '## Benefits',
      '{ flare let:benefits model:auto:fast max:2000 `List three benefits of moving a small team to a four-day week. One line each.` }',
      '',
      '## Recommendation',
      '{ flare model:auto:fast max:2000 `In two sentences, should the team try it for a quarter?',
      '',
      'Risks:',
      '{$risks}',
      '',
      'Benefits:',
      '{$benefits}` }'
    ),
  },
  {
    id: 'ask-the-panel-if-unsure',
    title: 'Ask the panel only when needed',
    category: 'Decide',
    description:
      'One fast model answers and a second checks the answer. The three listed models are asked only when the check says no.',
    text: '{ flare first:auto:fast check:auto:small model:auto:large,auto:small,auto:fast max:4000 vote:auto:small `A bat and a ball cost 1.10 together. The bat costs 1.00 more than the ball. What does the ball cost? Give the amount and one line of working.` }',
  },
];
