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

A recorded model is left out as soon as the catalog holds the same model, under
any of its IDs or the same name.

## What is recorded

- `released`: the day the model opened in the provider's API under this ID, or
  its public launch when it never did. It may have reached the provider's own
  apps earlier, and Epoch AI often dates the announcement or an earlier preview
  instead. A preview that had its own ID is described in `note`. `YYYY-MM` when
  the provider states only the month.
- `deprecated`, `retired`, `replacement`: as the provider announced them.
  `retired` may be in the future; pages switch on that day without an edit.
- `priceIn`, `priceOut`: standard USD per 1M tokens. For a retired model, the
  last price listed.
- `independentDate`: no dated official notice survives, so the date is Epoch
  AI's.
- `name`: only for a model the catalog does not have.
- `sources`: keys into the file's own source list. Archived copies are used where
  the provider's page is gone.

Leave out what cannot be sourced. A catalog model without a recorded release
shows the day it was first tracked; `UNDATED` in
`scripts/model-history.test.ts` lists the known ones.

Out of scope: dated snapshots of a model already listed, embedding and media
models from before the catalog, and models offered only to selected partners
without a public page.

## Changing it

1. Read the provider's changelog and deprecation page:
   [OpenAI](https://developers.openai.com/api/docs/deprecations),
   [Claude](https://platform.claude.com/docs/en/about-claude/model-deprecations),
   [Gemini](https://aistudio.google.com/docs/deprecations).
2. Edit the entry, or add one, with its source. Set `checkedOn` only after
   reading every entry in the file again.
3. Run `npm run test:history`. It checks the files, that every catalog model in
   the fixture is covered, that every replacement has a page, and that no
   benchmark result moves to another model.

Release dates of new lineup models arrive by themselves. A newly announced
deprecation does not: nothing polls the deprecation pages, so it shows only after
an edit here.
