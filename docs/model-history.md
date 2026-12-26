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

Left out on purpose:

- numbered or dated versions of a model already listed, except those recorded as
  its aliases, and the Claude 1.x versions between
  Claude 1 and Claude 2;
- the smaller GPT-3 models (`ada`, `babbage`, `curie` and their text versions);
- PaLM, Imagen, Veo and embedding models from before the catalog. DALL·E 2 and 3
  and Gemini 2.5 Flash Image are included;
- experimental Gemini IDs, except 2.0 Pro and 2.0 Flash Thinking;
- Gemini Deep Think, Decision, Robotics, Lyria 3 and the Gemini 2.5 speech and
  native-audio models;
- models offered only to selected partners without a public page.

## Where it is drawn

`/history` lists every dated model by day (`src/lib/model-timeline.ts`). The home
chart draws the same list over one year (`/?span=year`) and over everything on
record (`/?span=all`): one leaf per model, and a stem that rises by one for each.
Its first view, 90 days, counts something else: releases of the coding tools.

- A model that was only announced is listed as such and never counted.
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
