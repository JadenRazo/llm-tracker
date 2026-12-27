# Recorded model history

The catalog (`models`) starts on the day this tracker began polling. It cannot
say when an older model was released, and it has no row for a model that was
retired before then. `content/model-history/{claude,openai,gemini}.json` holds
those facts. `src/lib/model-history.ts` merges them in when a page is read.

Nothing here is written to the database. A row for an old model would look newly
discovered, enter the feeds, and make the catalog pollers re-read a dead page.

## Which value wins

1. The provider's current lineup (`src/lib/lineup/`), for release dates.
2. The catalog row.
3. The recorded entry, only for what the first two do not hold.

A price is taken whole: when the catalog holds one side, the recorded price is not
used to complete it. A recorded value applies only to a model of the same
provider.

A recorded model is left out as soon as the catalog holds the same model, under
any of its IDs, or under an ID nobody recorded but the same name. Every recorded
alias of a model redirects to the one page that shows it, and Compare accepts it. The
benchmark matcher also reads those IDs; see [benchmarks](benchmarks.md).

## What is recorded

- `released`: the day the model opened in the provider's API, under this ID where
  one was published, or its public launch or announcement when it never opened
  there. It may have reached the provider's own
  apps earlier, and Epoch AI often dates the announcement or an earlier preview
  instead. A preview that had its own ID is described in `note`. `YYYY-MM` when
  the provider states only the month.
- `deprecated`, `retired`, `replacement`: as the provider announced them.
  `deprecated` is the day it names, or else the day it announced the shutdown.
  `retired` may be in the future; pages switch on that day without an edit, so it
  holds only a date the provider committed to.
- `earliestShutdown`: a "not before" date. Google's deprecation table gives these
  for models it has not deprecated. It never ends a model.
- `undated`: `deprecated` or `ended` when the provider says so without a date.
- `priceIn`, `priceOut`: standard USD per 1M tokens. For a retired model, the
  last price listed. Where input or output has several rates, the rate of the
  model's main output (image, audio, video), with the others in `priceNote`.
  Prices per minute, per song or for input alone are left out.
- `nextPrice`: an announced change; it takes effect on its day.
- `idPublished: false`: the provider published no API ID. The `id` is then only
  the address of the page here, and is not shown as a model ID. Until the model
  has ended, its date reads "Announced", not "Released", and the model list counts
  it as not available. When the provider publishes an ID, update the entry.
- `inApi: false`: never offered through the provider's API. Use it only when that
  is certain: the page says so in as many words.
- `pageGone`: the provider removed the model's own page, so it is not linked.
- `independentDate`: no dated official notice survives, so the date is Epoch
  AI's.
- `aliases`: other IDs of the same model. A version with its own price or
  shutdown is another model and gets its own entry.
- `access`: who can use the model, when that is not everyone with an API account. A
  few words, shown on the model's page and on Compare; `note` may say more.
- `aliasOf`: the provider's own page says that this ID only leads to another model,
  which is on record itself ("An alias for …", or the same version behind both
  IDs). Use it when the provider lists the ID as a row of its own; any other
  second ID goes in `aliases`. Such an entry keeps its row and its page, is marked
  "Alias of …", and is not counted as a model anywhere. An ID with a version of
  its own, such as `chat-latest`, is a model and has no `aliasOf`.
- `apiId`: the ID the API takes, when the catalog's ID is only the address of the
  provider's page. It is shown and copied in place of the catalog's.
- `name`: only for a model the catalog does not have. Such an entry needs
  `released`; an entry that completes a catalog row may leave it out.
- `checkedOn` on an entry: the day it was read, when that is later than the
  file's.
- `sources`: keys into the file's own source list. Archived copies are used where
  the provider's page is gone.

Leave out what cannot be sourced. A catalog model without a recorded release
shows the day it was first tracked; `UNDATED` in
`scripts/model-history.test.ts` lists the known ones.

Left out on purpose. The bold words are the ones `/history` shows: they are
`LEFT_OUT` in `src/lib/model-timeline.ts`, and a test compares the two lists.

- **dated copies, most previews and special set-ups of a model already listed**:
  numbered or dated versions, except those recorded as aliases; previews that
  became a stable model, which `note` describes, except the three Gemini previews
  the catalog holds; the `-healthcare` and `-law` versions, `ft-o4-mini` and
  `gemini-3.1-pro-preview-customtools`;
- **IDs whose lab gives no release date, such as claude-1.3 and gpt-5-search-api**:
  also Claude 1.1, 1.2 and Instant 1.1. A catalog model without a date is on
  record, and `/history` names it below its list;
- **the smaller sizes of GPT-3, Gemma and OpenAI’s first embedding models, and the
  special versions of Gemma**: `ada`, `babbage`, `curie` and their text versions;
  the largest size of each embedding family is included, one entry for a pair of
  document and query models; CodeGemma, PaliGemma, MedGemma, EmbeddingGemma and
  the other models built on Gemma;
- **Google’s other models from before Gemini or outside its API, such as PaLM and
  Imagen 2**: also `embedding-gecko-001`, Veo 1 and Gemini Deep Think. Imagen, Veo
  and Lyria are included from the version that opened in the Gemini API;
- **most experimental Gemini versions**: only 2.0 Pro and 2.0 Flash Thinking are
  included, because neither became a stable model;
- **agents, such as Google’s Deep Research**: also Antigravity. `o3-deep-research`
  and `o4-mini-deep-research` are models of their own and are included;
- **models made for a lab’s own apps, such as GPT-5.3-Codex-Spark**: also
  `gpt-5-codex-mini`, which the API changelog never lists;
- **research projects other than GPT-1 and GPT-2, such as the first DALL·E of
  2021**: also CLIP and Jukebox. Open weights that OpenAI or Google released for
  developers are included, with `access` saying so;
- **models given only to selected partners without a public page**.

A year without a release shows 0 on the page. No year does today: the only model
of 2021 is Codex, which opened in a private beta that August.

## Where it is drawn

`/history` lists every dated model by day (`src/lib/model-timeline.ts`), with the
performance score beside each model that has one.

The home chart shows performance, not the number of releases. Its height is the
Epoch Capabilities Index, the one benchmark that covers every current model and
reaches back to 2023 (see [benchmarks.md](benchmarks.md)). `indexReleases` in
`src/lib/benchmarks/identity.ts` finds the release each result is about, for Compare
and the model pages too, and `src/lib/season.ts` draws it over 90 days
(`/?span=days`), one year (`/`) and everything since 2023 (`/?span=all`):

- A score belongs to one release. The versions of a model share its name, so the name
  only says which entries come into question, and the day decides: the index's day is
  the entry's own, or at most three days from it (the index often has the day of the
  announcement), or it is the day inside the ID. A name that is itself the ID of an
  entry means no other entry, also when that one is only planned. Only then does the
  result get our day and page, and `/history` its score. Every other result stays in
  the chart under the index's own name and day. `scripts/season.test.ts` holds the rule
  for every pair in the saved index and names the results left without a page.
- A model whose day has not come, or that was only announced, is known by its name on
  any day the index gives it, also with an addition such as "(preview)", and never
  raises a line.
- A line is the best released model a lab had by then. It is level until the day a
  better one comes out, goes straight up on that day and never falls.
- Beside the lines stand models a lab offers today (its lineup) that are not its best,
  because visitors look for the newest model first: all of them over 90 days, and those
  of each lab's newest such day over a longer time. Every other model is on `/history`
  only: with all of them the chart took longer to read than its answer is worth.
- Names stand in the drawing in this order while there is room: each lab's best, the
  models beside the lines from the newest on, and those that took the lead by the
  largest steps. A model of the last 30 days may have its name at the end of a thin
  line. "Claude" is left out there. Each lab's best is also named beside the drawing, or
  below it on a phone.
- A press on a point opens the day of that model and names every model in the drawing that
  came out on it, also those beside the lines. A mark stands in the middle of its day, the
  slider's value is the end of it: `pressedDay` holds the half day between them.
- The page states scores, not winners, and says that a few points apart is no clear
  lead: the published intervals overlap there.
- When the last check of the scores failed or is overdue, the chart and `/history` say
  when they were last checked (`scoresNote`). Without scores, models or lineups
  there is no chart, and `/history` explains only the marks it shows.

- A model that was only announced is listed as such and never counted. Neither is
  an entry with `aliasOf`. `counts()` is the one rule for every total, bar
  and ring.
- A date with only a month stands at the end of that month, because only then is
  the model certain to be out, and the page says that the day was not published.
- The named rings are the first model of every new number of a lab ("GPT-4",
  "Claude 3") and today's flagships. A rule finds them in the names; there is no
  list to maintain.
- A model without a date is named at the end of `/history`, not placed.

## Changing it

1. Read the provider's changelog and deprecation page:
   [OpenAI](https://developers.openai.com/api/docs/deprecations),
   [Claude](https://platform.claude.com/docs/en/about-claude/model-deprecations),
   [Gemini](https://aistudio.google.com/docs/deprecations).
2. Edit the entry, or add one, with its source. Set `checkedOn` on the entry. Set
   the file's only after reading every entry in it again.
3. A model the catalog has gained since the fixture was saved: add it to
   `scripts/fixtures/model-history/` too, or the tests treat its entry as one
   that needs a name.
4. Run `npm run test:history`. It checks the files, that every catalog model in
   the fixture is covered, that every replacement has a page, and that no
   benchmark result moves to another model.

Release dates of new lineup models arrive by themselves. A newly announced
deprecation does not: nothing polls the deprecation pages, so it shows only after
an edit here.

## Days of old tool versions

`content/release-dates/claude-code.json` holds the publishing day of 396 Claude Code versions from before May 2026, read
once from npm. The changelog of Claude Code states no dates, and this tracker began in April 2026, so without the list
those versions would carry the day the tracker first saw them. `withReleaseDates` in `src/lib/release-dates.ts` fills
the day in when a page or a feed is read. Nothing is written to the database, and a day that a source states always
comes first. A version without any stated day stands under the first day that any of its rows was seen, and is shown as "date
not stated". Newer versions need no entry: their npm rows arrive with a date.

The same function gives a release one day everywhere: the first that any of its rows states. The home page, the pages of
a provider and the feeds all read their rows through `src/lib/updates-read.ts`, which hands it every row of a release,
also one that the list itself does not reach.
