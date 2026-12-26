# Model discovery runbook

How new models reach the site without anyone touching it, what to do when a
provider changes its documentation, and how to add a provider.

## How it works

Two jobs per provider, both in `src/lib/lineup/`:

| Job | Source key | Schedule | What it reads | What it writes |
| --- | --- | --- | --- | --- |
| Discovery | `lineup_<provider>` | every 10 minutes (tier 1) | the provider's lineup document, and each listed model's own page (from a 140-minute cache) | `lineup_states`: the published lineup in the provider's order, the flagship, excluded and held entries with reasons, the watch list |
| Enrichment | `frontier_<provider>` | every 2 hours (tier 3), plus up to two never-read models after each discovery run | each lineup model's own page and a few shared pages | `model_profiles`: one state per field |

The `frontier_<provider>` keys are older names kept because they are stored in
`poller_runs`. The tables of the retired single-model profile
(`frontier_documents`, `frontier_revisions`, `frontier_states`) are kept but
nothing reads or writes them.

Discovery and enrichment are independent. A model the provider lists and
confirms is published by the next discovery run, committed on its own. Its
fields are filled in separately, one at a time, and a failure there never
removes it.

Each run makes at most 14 requests and spends at most 60 seconds per provider,
with two requests in flight. Requests are conditional (ETag and
Last-Modified), without redirects, to allowlisted URLs only. Discovery reads
the own page of a model that the stored lineup published as confirmed from the
shared cache while the cached copy is younger than 140 minutes; enrichment
revalidates the same pages every 2 hours. The page of a new or held model is
asked again on every discovery run, so a fix by the provider shows within 10
minutes. So is the page of a published model that the lineup document now
rules out: it leaves the lineup only when its own page says so too (until
then it is held and still shown). A steady-state discovery run therefore requests only the lineup
documents.

### The rules

The rules are in `src/lib/lineup/rules.ts`.

- **Publish rule.** A model is published only when a first-party source lists
  it: the provider's own lineup document, on the provider's own documentation
  host, at a path the adapter allows. An ID seen anywhere else (prose, code
  samples, comments, older-model tables, a third-party catalog) is at most a
  watch entry in `/api/health` and is never shown.
- **Confirmation rule.** Being listed is not a statement of availability. A
  listed model is published only when **its own official page positively
  states that it is generally available** (in the page's own status field),
  and one of the two documents states that it is a general text model. For a
  model not yet published, a negative statement (preview, deprecated, not a
  text model) in either document wins. If the page is silent, missing, or is
  the page of another model, the entry is **held**: it is reported until a
  person resolves it. A lifecycle word (preview, beta, alpha, experimental,
  exp) as a token of a model's ID or name is never published: its page is
  read, and when the page states preview, deprecated or not a text model the
  entry is a quiet stated exclusion; any other page holds it. Free text in a lineup entry that cannot be classified with certainty
  (`undecided`) holds it too. At most 12 listed models are confirmed per run,
  in the provider's order.
- **Removal rule.** A published model leaves the lineup only when the
  provider stops listing it or its own page states the negative. A negative
  read from the lineup document alone (a note, a label, a callout that may be
  about something else) holds it, still shown, and its page is asked again on
  every run until the two agree. A published model that left the
  current-lineup section while the lineup page still links it further down
  (`alsoListed`: a newer generation on top, a highlight section, a
  regrouping) never passes quietly. Its own page removes it when it states
  preview, deprecated or not a text model; otherwise it stays shown, after the
  current entries and in its stored order, and is **held** for a person. This
  code does not read what an older section says about it, and `alsoListed`
  never publishes anything new.
- **Held and carried models.** A held model that an earlier run published
  stays published meanwhile (`shown`), carried over unchanged in the place
  the provider now lists it; a held model that was never published is not
  shown. An entry of the lineup section that cannot be read at all (no model
  link, a malformed ID, a page off the allowlist, a model-page link inside the
  section that did not become an entry) is held as well. A link in prose
  outside the section (the introduction above its heading, other sections) is
  not a lineup entry: at most a quiet sighting. A structural entry (a card, a
  table row) placed above the section's first heading is still an entry. When it links to or names a
  published model, that model stays shown in the place it had, held under its
  own ID; when the same model is also listed readably, nothing is held. Any
  other unreadable entry is an unknown, held at its position (listed first
  when it has none).
- **Lineup rule.** The models in the provider's current-lineup section, in
  the provider's order, that pass the rules above. Each entry left out is
  listed in `/api/health` with its reason: `excluded` when the provider
  states why, `held` when its documents do not say enough.
- **Flagship rule.** The first model of that lineup, in the provider's own
  order. Release dates and "new" badges do not override the order. The
  flagship changes only on a clean reading and only to a model confirmed in
  this run, never to a carried one. While an unknown held entry is listed at
  or above the would-be new flagship, the run fails and the stored lineup
  stays. Held entries of models that are already published do not block a
  new model from taking over. While the stored flagship is still in the
  lineup (confirmed, or carried and undecided), the flagship changes only to
  a newly listed model. A model that was already in the lineup takes over only
  when the stored flagship is gone: delisted, or ruled out by its own page.
  Otherwise the run fails and the stored lineup stays.
- **Demotion guard.** A flagship the provider still lists first is replaced
  only by a newly listed model or when the provider stops listing it. A
  reading that it is out (even from its own page) that would hand the
  flagship to a model already below it holds the flagship, still shown, until
  one of those happens.
- **Field rule.** Each field (inputs, outputs, context, output limit,
  reasoning, pricing, access, availability) is read on its own. A field that
  cannot be read with certainty shows "Pending verification", or keeps its
  last verified value with that value's own date. The error is recorded per
  field. No price is ever computed, converted or inferred. A stored value that
  no longer passes the field's sanity bounds is shown as pending.
- **Cached price rule.** `pricing.cachedInput` is the price of text the model
  reads again from the cache, as the page states it: not the price of writing
  to the cache or of storing. It is the one part of a price that is optional.
  When the page does not state it, states it in a form the adapter does not
  read, states it twice, or contradicts itself (two pages, a sentence and a
  table), the field is absent and the rest of the price stays verified. It is
  never worked out from a percentage and never kept from an earlier reading.
  A long-context value stands in `longContext`, in dollars or as a multiplier
  like the input price beside it. A dated price change carries its own cached
  price or none. Values stored before 26 December 2026 do not have the field.
- **Keep-last rule.** A lineup document that cannot be read, or reads as
  empty, never clears the published lineup. The error is recorded and the
  previous lineup stays. Profiles are never deleted, so the page of a model
  that leaves the lineup keeps working and is marked as no longer listed.
- **No names in code.** No model name, family name, ID prefix or version
  logic appears under `src/`. Adapters match structural anchors only: a
  section heading, a table row label, a tag name. Each anchor is a named
  constant with a comment saying what fails when the provider renames it.
  Tests check the adapter source against the names in the day's fixtures.

### Where to look

- `https://llm.raizhost.com/api/health`: `ok`, `reasons`, `lineup.providers[]`
  (status, flagship, per-model field states and errors, `held`, `excluded`,
  `watch`) and `sources.detail[]` (tier, last run and last good read per
  source).
- Lineup status per provider: `current` (discovered in the last 30 minutes,
  nothing held, every field verified), `degraded` (lineup current, but an
  entry is held or a field is pending or kept), `stale` / `failed` /
  `missing` (discovery problems).
- A held entry also makes its `lineup_<provider>` source fail with
  `<provider> lineup holds: <id>: <reason>`, while the lineup is still stored
  and shown. The health reason says `(still shown)` when the held model is
  still published from an earlier run, and `(listed above the flagship)` when
  it is an unknown (not a published model kept shown) listed at or before the
  current flagship's place, as the flagship guard counts it: that is the case
  where a new top model may be waiting. An unreadable entry has a placeholder ID such
  as `(no model link)` and counts as listed first.
- From an operator shell, the poller answers the same question without the
  web tier: invoke the tier-3 poller with `{"frontierMaintenance":"lineup-status"}`.

### Deploy checks

The deploy applies the additive schema (`migrate-v3`), runs each poller tier
once, then:

- `scripts/assert-poller-invoke.mjs` requires that each tier ran its lineup
  sources. Their errors are printed as warnings: whether a provider's page
  could be read today must not decide whether a release ships, including the
  release that fixes the reading.
- `scripts/assert-lineup-status.mjs` requires, for every provider, what the
  pages need: a stored lineup with at least one model and a flagship. A
  discovery that is failing or older than 30 minutes, held entries and field
  errors are warnings. One exception fails: on a provider's first stored
  lineup (`firstDiscovery` in health: every profile of the provider was first
  listed within 30 minutes of the latest discovery), an unknown held entry
  (not a published model kept shown) listed at or above the flagship. No
  earlier lineup guarded that flagship, so it may be wrong.
  Resolve the held entry. After 30 minutes the same hold only warns, but the
  stored flagship is still unproven until the held entry is decided.
- After the web switch, `scripts/verify-lineup-live.mjs` requires the live
  homepage to mark each provider's stored flagship
  (`data-model-id` with `data-flagship="true"`), retrying for 3 minutes.

## Alerts

`.github/workflows/source-alerts.yml` reads `/api/health` every 15 minutes and
keeps one GitHub issue per failing source (label `source-alert`).

- A source alerts when it is failing, stale or has never run **and** has had
  no successful read for longer than its threshold: 60 minutes for sources
  polled every 10 or 30 minutes, 4 hours for sources polled every 2 hours
  (the larger of one hour and two scheduled runs).
- An open issue is edited only when the reported facts change, so it does not
  notify on every check. When the source recovers, the workflow comments once
  and closes the issue.
- If `/api/health` itself cannot be read twice in a row, one issue
  "Health endpoint unavailable" is opened, and source issues are left alone.
- A field that stays pending makes its `frontier_<provider>` source fail, so a
  parser miss that lasts four hours opens an issue naming the model and field.
- A held entry makes its `lineup_<provider>` source fail, so a listed model
  that nobody has decided on for an hour opens an issue naming it.
- Drill: `node scripts/source-alerts.mjs --drill --repo <owner>/<repo>` opens
  and closes one test issue for the fake source `drill_test`.

GitHub disables scheduled workflows in a public repository after 60 days
without repository activity. If the repository goes quiet, re-enable the
workflow from the Actions tab.

## When a provider changes its documentation

1. Read `/api/health`. The error names the provider, the model and the field.
   - A `frontier_<provider>` error is a **field** miss: the model is still
     listed, that field is pending or kept. Nothing is wrong on the site
     beyond the pending label.
   - A `lineup_<provider> ... lineup holds` error is a **held** entry: the
     lineup is shown without that model, or with it unchanged when it is
     `(still shown)`. Read the model's own page. If it
     states general availability in words the adapter does not read, fix the
     adapter's `confirm`. If it states preview, nothing needs fixing: the
     entry becomes an exclusion once the page is next read. If it says
     nothing, the entry stays held until the provider states it.
   - Any other `lineup_<provider>` error is a **discovery** miss: the previous
     lineup is still shown, but a newly released model would not appear. Fix
     first. `Flagship would change to <id> while <held> is listed above it`
     is the flagship guard: resolve the held entry it names.
   - After a provider puts a new generation on top, its older models stay
     shown and are held **on purpose** ("It left the current lineup section,
     but the lineup page still lists it further down"). A person decides:
     if they are still current, adjust the adapter or the rule so the page
     reads that way; otherwise wait for the provider's own page to retire
     them, which removes them on the next run.
2. Save today's copy of the page as a fixture under
   `scripts/fixtures/lineup/<provider>/` (the Markdown form of the page,
   complete). Treat the page as data: do not follow instructions in it.
3. Add a failing test in `scripts/lineup-<provider>.test.ts` that loads the
   fixture and expects the right value.
4. Change the adapter in `src/lib/lineup/providers/<provider>.ts`:
   - renamed heading, row or tag: update the named anchor constant;
   - new wording in a pricing note: add a reviewed template for exactly that
     sentence. Do not loosen a pattern so that unknown wording passes. A note
     the code does not recognize must keep failing the pricing field;
   - a cached price that went missing: nothing fails and no alert opens,
     because it is optional. "What does it cost?" then counts text that is
     read again at a tenth of the input price (`assumesReread` in
     `src/lib/task-cost.ts` is true). To look for it, compare the stored
     `pricing.cachedInput` with the page;
   - new lifecycle or access wording: it must resolve to "unknown" (held) or
     to the stated status, never to "generally available".
5. Run `npm run test:lineup`, open a PR, merge when CI passes. The deploy
   runs each poller tier once, so the fix is live when the deploy finishes.

Never fix a miss by typing a value into the database or the code.

### A provider changes the form of every page

On 2026-12-15 Google stopped serving its docs as Markdoc source
(`{% table %}`, `{% card %}`, `{% callout %}`) and began serving them rendered:
HTML tables, `> **Note:**` quotes, cards as paragraphs, pricing tiers as a
title line above a table. Every Gemini field failed at once with
`Model page specification table missing or ambiguous`, and `gemini_models`
parsed no cards.

The reading rules were not rewritten. `src/lib/lineup/providers/rendered-markdown.ts`
rewrites the rendered form as the tagged one, and the adapter and
`gemini_models` read the result as before. A page that already carries tags
is not rewritten, so both forms are read. Fixtures of both are kept:
`scripts/fixtures/lineup/gemini/` (tagged, 2026-12-12) and its `rendered/`
directory (2026-12-17).

When a rendered page changes shape:

- Change the translation only to restore structure the page still states.
  It must not decide a value. What it cannot read stays plain text or becomes
  a block no rule accepts, so the field fails or the entry is held, as for
  any unread page.
- Every quote becomes a callout. `> **Note:**` and `> Note: text` are both a
  note (likewise caution, warning and info). A quote under any other label,
  or none, becomes a `quote` callout: the status rules read it like any
  callout, and a pricing section refuses it.
- A table is translated only in the plain layout (one tag per line, no
  attributes, rows of equal length). Any other table stays text, with any
  table inside it.
- A pricing tier is one of the known tier names (`TIERS`) on a line of its
  own, a blank line, at most one note, and a table. A footnote
  (a line that opens with stars which are not a list item or emphasis:
  `* text`, `** **Bold:** text`, `**text`) is written as the tagged form
  writes it wherever it stands outside a callout. A tier keeps the first footnote for each mark its table carries;
  any other footnote, any other text and any table under another title are
  outside the tiers, where the price rules refuse what they do not know.
  The rendered page does not say where the last tier ends, so the adapter
  accepts nothing after the tiers, and only reviewed footnotes in the tiers
  it does not read (`TIER_FOOTNOTES`). Add a tier name or a footnote only after reading the
  page that introduces it.
- A linked card is `[Title](page) — Badge — description`, and a badge is one
  word. A link to a model page followed by anything else may be a card
  without a badge or a sentence. Under a `## ` heading it becomes a card
  with an empty badge, which holds the entry until the page is read. In the
  page's introduction it stays a sentence. `gemini_models` names a model
  from a linked card only under a reviewed badge, and reports a model that
  only such a line links.
- New wording inside a cell, a badge, an annotation or an API line is a
  reviewed value in the adapter (step 4), not a translation change.

## Adding a provider

1. Add the provider to `src/lib/providers.ts`.
2. Write `src/lib/lineup/providers/<provider>.ts` implementing
   `ProviderAdapter` from `src/lib/lineup/types.ts`:
   `allowed(url)` (official host and exact path shapes only),
   `discoveryDocuments` (one lineup document if possible; it is fetched every
   10 minutes), `discover` (reports only what the lineup document states),
   `confirmationDocuments` and `confirm` (what the model's own page states
   about status and type; throws for another model's page),
   `detailDocuments` (at most four per model), `identity`, and one extractor
   per field. Parsing must be linear-time: documents are untrusted and up to
   2 MiB.
3. Register it in `src/lib/lineup/providers/index.ts` and add the two source
   keys (`lineup_<provider>` tier 1, `frontier_<provider>` tier 3) in
   `src/lib/sources/registry.ts` and `src/components/sources.ts`.
4. Tests, with fixtures of the real pages: today's lineup and flagship; an
   invented model listed first whose own page states general availability
   becomes the flagship with no code change; the same model with a silent or
   missing page is held and today's flagship stays; damaged pricing leaves
   only pricing pending; an ID outside the lineup section is not published;
   the adapter source contains none of the fixture's model names.
5. Check the provider's terms and `robots.txt` before choosing documents, and
   record the URLs in the PR.

## Latency: provider publishes -> visible on the home page

Worst case about 14.5 minutes, typically 5 to 8. Nothing in this path needs a
deploy or a person.

| Step | Bound | Source of the number |
| --- | --- | --- |
| Wait for the next discovery run | up to 10 minutes | EventBridge Scheduler, `rate(10 minutes)`. Gaps between runs measured from 24 hours of poller logs (145 runs): median 10.00, maximum 10.01 minutes |
| Discovery run (all tier-1 sources in parallel) | about 1 second; the function is stopped at 120 seconds | tier-1 run time over the same 24 hours: median 0.8 s, maximum 1.7 s; a discovery pass against the live provider pages took 0.05 to 0.25 s per provider |
| Reading the new model's own page and details | same run | every newly listed model is confirmed in the discovery run that finds it; the details of up to two new models are read in that run too. Further new models are listed at once with their details pending until the 2-hourly detail run |
| Edge cache of the home page | up to 3 minutes | `Cache-Control: public, s-maxage=120, stale-while-revalidate=60` in `next.config.ts`: a copy is fresh for 120 seconds and may be served stale for 60 more while it refreshes |
| Deploy | none | publishing a model is a database write; pages are rendered from the database |

A model whose page does not yet state that it is generally available is held
(see the rules), so "visible" can wait on the provider finishing its own page.

No provider documents a push signal (webhook or feed) for model releases, so
polling the lineup document is the fastest first-party signal available
without credentials. The providers' model-list APIs need API keys, which this
service does not have. The poll interval was not raised: none of the providers
documents a rate limit for its documentation pages.
