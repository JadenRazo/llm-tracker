// Recorded release and retirement facts: valid, complete against the catalog,
// and unable to change what the pollers and benchmarks already say.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ModelTable } from "@/components/model-table";
import { benchmarkCell, compareBenchmark, resultsByModel, settingLabel, type ComparedModel } from "@/lib/benchmarks/compare";
import { parseArcPrize, parseEpochArchive } from "@/lib/benchmarks/feeds";
import { PriceLanes } from "@/components/benchmarks/price-lanes";
import { distinctNames, matchingOptions, optionNote } from "@/lib/benchmarks/selection";
import { selectTracked, trackedModels } from "@/lib/benchmarks/view";
import type { Model } from "@/lib/db/schema";
import { boardRow } from "@/lib/lineup/board";
import { comparisonRows, differingRows, type ModelView } from "@/lib/lineup/view";
import { selectModels } from "@/lib/model-catalog";
import { CATALOG_MODEL_ID } from "@/lib/model-directory";
import { HISTORY_FILES, MODEL_HISTORY, absentModels, catalogListing, formatRelease, historyFileSchema, historyFor, lifecycle, lifecycleLabel, loadHistory, pageIdFor, pagePrice, publishedId, recordedPrice, recordedSources, recordedView, releaseWord, withRecordedEnd, type ModelHistory } from "@/lib/model-history";
import { LEFT_OUT, byYear, counts, landmarks, timeline } from "@/lib/model-timeline";
import { PROVIDERS } from "@/lib/providers";

// Every model the live catalog listed on the day the history was recorded.
const catalog = JSON.parse(readFileSync("scripts/fixtures/model-history/catalog-2026-12-25.json", "utf8")) as ComparedModel[];
const directory = catalog.map((m) => ({ ...m, firstSeenAt: "2026-12-25T00:00:00.000Z" }));
const today = "2026-12-25";

/** An entry with nothing but what a test sets. */
const recorded = (values: Partial<ModelHistory>): ModelHistory => ({ id: "example", provider: "openai", name: "Example", aliases: [], inApi: true, idPublished: true, released: "2024-01-02", independentDate: false, context: null, maxOutput: null, priceIn: null, priceOut: null, pageGone: false, checkedOn: today, sources: [], ...values });

/** Catalog models whose provider publishes no dated release notice. Nothing is guessed for them. */
const UNDATED = ["gpt-4o-transcribe-diarize"];

test("every history file is valid and each source it lists is used", () => {
  for (const file of HISTORY_FILES) {
    const result = historyFileSchema.safeParse(file);
    assert.ok(result.success, JSON.stringify(result.error?.issues.slice(0, 5)));
    const used = new Set(result.data.models.flatMap((m) => m.sources));
    assert.deepEqual([...used].filter((key) => !result.data.sources[key]), [], "undefined source");
    assert.deepEqual(Object.keys(result.data.sources).filter((key) => !used.has(key)), [], "unused source");
  }
  assert.deepEqual(new Set(MODEL_HISTORY.map((m) => m.provider)), new Set(PROVIDERS));
});

test("an ID or alias belongs to one entry, and dates and prices are consistent", () => {
  const ids = MODEL_HISTORY.flatMap((m) => [m.id, ...m.aliases]);
  assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), []);
  for (const m of MODEL_HISTORY) {
    assert.match(m.id, CATALOG_MODEL_ID);
    // A month sorts before every day in it, so plain string order is date order.
    const released = m.released ?? "";
    assert.ok(released <= m.checkedOn, `${m.id} released after it was recorded`);
    if (m.deprecated) assert.ok(released <= m.deprecated && m.deprecated <= m.checkedOn, `${m.id} deprecated`);
    if (m.retired) assert.ok((m.deprecated ?? released) <= m.retired, `${m.id} retired`);
    assert.equal(m.priceIn === null, m.priceOut === null, `${m.id} has half a price`);
    if (m.nextPrice) assert.ok(m.nextPrice.from > released, m.id);
  }
});

test("every catalog model has a recorded release, except the ones without a dated notice", () => {
  assert.deepEqual(catalog.filter((m) => !historyFor(m.id)?.released).map((m) => m.id).sort(), UNDATED);
  for (const m of catalog) if (historyFor(m.id)) assert.equal(historyFor(m.id)!.provider, m.provider, m.id);
});

test("a recorded model is either in the catalog or can stand alone, and no guard hides one", () => {
  const known = new Set(catalog.map((m) => m.id));
  for (const m of MODEL_HISTORY) assert.equal(m.name === null, [m.id, ...m.aliases].some((id) => known.has(id)), m.id);
  assert.deepEqual(absentModels(catalog).map((m) => m.id), MODEL_HISTORY.filter((m) => m.name).map((m) => m.id));
});

test("every named replacement has a page", () => {
  const known = new Set([...catalog.map((m) => m.id), ...MODEL_HISTORY.flatMap((m) => [m.id, ...m.aliases])]);
  assert.deepEqual(MODEL_HISTORY.filter((m) => m.replacement && !known.has(m.replacement)).map((m) => `${m.id} -> ${m.replacement}`), []);
});

test("recorded models never take or blur a benchmark result a tracked model had", () => {
  const arc = JSON.parse(readFileSync("scripts/fixtures/benchmarks/arcprize-2026-11-17.json", "utf8")) as { evaluations: unknown[]; models: unknown[] };
  const rows = [...parseEpochArchive(new Uint8Array(readFileSync("scripts/fixtures/benchmarks/epoch-2026-11-17.zip"))), ...parseArcPrize(JSON.stringify(arc.evaluations), JSON.stringify(arc.models))];
  // The catalog with its release days: the index is matched by them too.
  const before = resultsByModel(rows, catalog.map((m) => ({ ...m, on: historyFor(m.id)?.released }))), after = trackedModels(directory, null, rows, today).byModel;
  assert.ok(before.size > 30);
  for (const [id, results] of before) assert.deepEqual(after.get(id), results, id);
  // Results published for retired models now have a model to belong to.
  const gained = [...after.keys()].filter((id) => !before.has(id));
  assert.ok(gained.length >= 10, gained.join(", "));
  // The best published run counts, also when its setting is a thinking budget; such a run never makes a leader.
  const sonnet = benchmarkCell("gpqa_diamond", "claude-3-7-sonnet-20250219", after.get("claude-3-7-sonnet-20250219"));
  assert.deepEqual([Math.round(sonnet.primary!.score * 10) / 10, settingLabel(sonnet.primary!)], [79.7, "64K thinking budget"]);
  assert.ok(sonnet.others.some((o) => settingLabel(o) === null), "the run without a budget is still listed");
  // Equal budgets and intervals far apart: still no leader, and the reason given is the budget.
  const pair = compareBenchmark("gpqa_diamond", ["claude-opus-4-6", "claude-haiku-4-5-20251001"].map((id) => ({ id, name: id, provider: "claude" as const })), after);
  assert.deepEqual(pair.cells.map((c) => settingLabel(c.primary!)), ["32K thinking budget", "32K thinking budget"]);
  assert.ok(pair.cells[0].primary!.low! > pair.cells[1].primary!.high!);
  assert.equal(pair.leader, null); assert.match(pair.verdict, /thinking budget is not a like-for-like setting/);
  // The only test it was run on names a recorded alias; the index names it by its month.
  assert.deepEqual(after.get("gemini-2.0-flash")?.map((r) => r.model), ["Gemini 2.0 Flash (Feb 2025)", "gemini-2.0-flash-001"]);
});

test("another official ID finds a result, but never takes a spelling another model uses", () => {
  const row = (model: string) => ({ model }) as Parameters<typeof resultsByModel>[0][number];
  const tracked = [{ id: "lab-one-2", name: "One 2", aliases: ["lab-one-2-001", "lab-two-2", "shared"] }, { id: "lab-two-2", name: "Two 2", aliases: ["shared"] }];
  const found = resultsByModel([row("lab-one-2-001"), row("lab-two-2"), row("shared")], tracked);
  assert.deepEqual([...found].map(([id, rows]) => [id, rows.map((r) => r.model)]), [["lab-one-2", ["lab-one-2-001"]], ["lab-two-2", ["lab-two-2"]]]);
});

test("a polled model hides a recorded one that reads the same, under any of its IDs", () => {
  const [entry] = absentModels([]);
  assert.ok(entry);
  for (const known of [{ id: entry.id, name: "Anything" }, { id: entry.id.toUpperCase(), name: "Anything" }, { id: "anything-else", name: entry.name }]) assert.ok(!absentModels([known]).some((m) => m.id === entry.id), JSON.stringify(known));
  const aliased = absentModels([]).find((m) => m.aliases.length)!;
  assert.ok(!absentModels([{ id: aliased.aliases[0], name: "Anything" }]).some((m) => m.id === aliased.id));
  assert.equal(historyFor(aliased.aliases[0])!.id, aliased.id);
});

test("a shutdown takes effect on its day, without an edit", () => {
  const entry = { inApi: true, deprecated: "2026-10-01", retired: "2027-04-01" };
  assert.deepEqual(lifecycle(entry, "2027-03-31"), { available: true, stage: "retiring", on: "2027-04-01" });
  assert.deepEqual(lifecycle(entry, "2027-04-01"), { available: false, stage: "retired", on: "2027-04-01" });
  assert.equal(lifecycleLabel(lifecycle(entry, "2027-03-31")), "Shuts down 1 Apr 2027");
  assert.equal(lifecycleLabel(lifecycle(entry, "2027-04-01")), "Retired 1 Apr 2027");
  assert.equal(lifecycle({ inApi: true, deprecated: "2026-10-01" }, today).stage, "deprecated");
  assert.equal(lifecycleLabel(lifecycle({ inApi: true }, today)), null);
  assert.deepEqual(lifecycle({ inApi: false }, today), { available: false, stage: "never-in-api", on: null });
  assert.equal(formatRelease("2026-06"), "Jun 2026");
  const priced = { ...MODEL_HISTORY[0], priceIn: 1, priceOut: 2, nextPrice: { from: "2027-01-01", in: 3, out: 4 } };
  assert.deepEqual([recordedPrice(priced, today), recordedPrice(priced, "2027-01-01")], [{ input: 1, output: 2, since: null }, { input: 3, output: 4, since: "2027-01-01" }]);
});

test("a model without a published end date is still marked, and an earliest date never ends one", () => {
  assert.deepEqual(lifecycle({ inApi: true, undated: "ended" }, today), { available: false, stage: "ended", on: null });
  assert.equal(lifecycleLabel(lifecycle({ inApi: true, undated: "ended" }, today)), "No longer offered");
  assert.deepEqual(lifecycle({ inApi: true, undated: "deprecated" }, today), { available: true, stage: "deprecated", on: null });
  assert.equal(lifecycleLabel(lifecycle({ inApi: true, undated: "deprecated" }, today)), "Deprecated");
  assert.deepEqual(lifecycle(recorded({ earliestShutdown: "2027-05-07" }), "2030-01-01"), { available: true, stage: "current", on: null });
});

test("an entry that contradicts itself is refused, and one bad file never breaks the others", (t) => {
  const file = (model: object) => ({ provider: "openai", checkedOn: today, sources: { a: { label: "A", url: "https://example.com/" } }, models: [{ id: "example", released: "2024-01-02", sources: ["a"], ...model }] });
  assert.equal(loadHistory(file({})).length, 1);
  assert.equal(loadHistory(file({ checkedOn: "2027-01-01" }))[0].checkedOn, "2027-01-01");
  assert.equal(loadHistory(file({ name: "GPT-1", inApi: false }))[0].idPublished, false);
  const error = t.mock.method(console, "error", () => {});
  const bad = [{ released: "2024-02-30" }, { released: undefined, name: "No date" }, { retired: "2027-01-01", undated: "ended" }, { deprecated: "2026-01-01", undated: "deprecated" }, { retired: "2027-01-01", earliestShutdown: "2027-01-01" }, { surprise: 1 }, { aliasOf: "example" }, { aliasOf: "example-1", aliases: ["example-1"] },
    { apiId: "example-1" }, { apiId: "example-1", aliases: ["example-2"] }, { apiId: "example-1", aliases: ["example-1"], idPublished: false }, { apiId: "example-1", aliases: ["example-1"], inApi: false }];
  assert.equal(loadHistory(file({ apiId: "example-1", aliases: ["example-1"] }))[0].apiId, "example-1");
  assert.equal(loadHistory(file({ aliasOf: "example-1" }))[0].aliasOf, "example-1");
  for (const model of bad) assert.deepEqual(loadHistory(file(model)), [], JSON.stringify(model));
  assert.equal(error.mock.callCount(), bad.length);
});

test("the page price names its day, keeps a polled price whole, and never completes half of one", () => {
  const polled = (pricingIn: string | null, pricingOut: string | null) => ({ pricingIn, pricingOut });
  const entry = recorded({ priceIn: 1, priceOut: 2, nextPrice: { from: "2027-01-01", in: 3, out: 4 } });
  assert.deepEqual(pagePrice(polled("8.0000", "0.4000"), entry, today), { input: 8, output: 0.4, text: "$8 / $0.4", when: "as first recorded", recorded: false });
  assert.equal(pagePrice(polled("8.0000", null), entry, today)!.text, "$8 / not reported");
  assert.equal(pagePrice(polled(null, "8.0000"), entry, today)!.text, "Not reported / $8");
  assert.deepEqual(pagePrice(polled(null, null), entry, today), { input: 1, output: 2, text: "$1 / $2", when: "on 25 Dec 2026", recorded: true });
  assert.deepEqual(pagePrice(null, entry, "2027-02-01"), { input: 3, output: 4, text: "$3 / $4", when: "since 1 Jan 2027", recorded: true });
  for (const over of [{ retired: "2026-01-01" }, { undated: "ended" as const }]) assert.equal(pagePrice(null, { ...entry, nextPrice: undefined, ...over }, today)!.when, "when last listed");
  assert.equal(pagePrice(polled(null, null), recorded({}), today), null);
});

test("every ID of a model leads to the one page that shows it", async () => {
  const listed = (...ids: string[]) => async (id: string) => ids.includes(id);
  const entry = recorded({ id: "main", aliases: ["old", "older"] });
  assert.equal(await pageIdFor("old", entry, listed()), "main");
  assert.equal(await pageIdFor("main", entry, listed()), "main");
  // The tracker lists the model under an alias: the recorded ID goes there, and that page is final.
  assert.equal(await pageIdFor("main", entry, listed("older")), "older");
  assert.equal(await pageIdFor("old", entry, listed("older")), "older");
  // Without a name there is no page to send anyone to.
  const unnamed = recorded({ id: "main", aliases: ["old"], name: null });
  assert.equal(await pageIdFor("old", unnamed, listed()), "old");
  // A failed read is not a missing model, unless the entry can be shown without one.
  assert.equal(await pageIdFor("old", unnamed, async () => null), null);
  assert.equal(await pageIdFor("old", entry, async () => null), "main");
});

test("a recorded end replaces the last status of an archived profile, and of no other", () => {
  const view = (archived: boolean) => ({ id: "example", provider: "openai", archived, fields: { availability: { text: "Available" }, context: { text: "1M" } } }) as unknown as Parameters<typeof withRecordedEnd>[0];
  const status = (archived: boolean, entry: ModelHistory | null) => withRecordedEnd(view(archived), today, entry).fields.availability.text;
  const over = recorded({ retired: "2026-12-01" });
  assert.equal(status(true, over), "Retired 1 Dec 2026");
  assert.equal(status(false, over), "Available");
  assert.equal(status(true, recorded({ retired: "2027-12-01" })), "Available");
  assert.equal(status(true, null), "Available");
  assert.equal(withRecordedEnd(view(true), today, over).fields.context.text, "1M");
});

test("a recorded fact stays with its own provider", () => {
  const entry = MODEL_HISTORY.find((m) => m.provider === "openai" && m.retired && m.retired <= today)!;
  assert.equal(historyFor(entry.id, "openai"), entry);
  assert.equal(historyFor(entry.id, "gemini"), null);
  const [other] = catalogListing("gemini", [row({ id: entry.id, provider: "gemini" })], new Map(), today);
  assert.deepEqual([other.releasedOn, other.available, other.status], [null, true, null]);
});

test("two versions with one name are both listed when only one of them is polled", () => {
  const history = [recorded({ id: "sonnet-june", name: "Sonnet" }), recorded({ id: "sonnet-october", name: "Sonnet (October)" })];
  assert.deepEqual(absentModels([{ id: "sonnet-october", name: "Sonnet" }], history).map((m) => m.id), ["sonnet-june"]);
  // An ID nobody recorded is matched on its name, as before.
  assert.deepEqual(absentModels([{ id: "sonnet-new-id", name: "Sonnet" }], history).map((m) => m.id), ["sonnet-october"]);
});

const row = (values: Partial<Model>): Model => ({ id: "example", displayName: "Example", provider: "openai", firstSeenAt: new Date("2026-04-19T00:00:00Z"), lastSeenAt: new Date("2026-12-25T00:00:00Z"), contextWindow: null, maxOutput: null, pricingIn: null, pricingOut: null, capabilities: {}, ...values });

test("the listing keeps polled values, fills only gaps, and prefers the lineup's release date", () => {
  const entry = MODEL_HISTORY.find((m) => m.provider === "openai" && !m.name && m.released)!;
  const [kept] = catalogListing("openai", [row({ id: entry.id, contextWindow: 123 })], new Map(), today);
  assert.deepEqual([kept.contextWindow, kept.releasedOn, kept.displayName], [123, entry.released, "Example"]);
  assert.equal(catalogListing("openai", [row({ id: entry.id })], new Map([[entry.id, "2020-01-02"]]), today)[0].releasedOn, "2020-01-02");
  const gap = MODEL_HISTORY.find((m) => m.context)!;
  assert.equal(catalogListing(gap.provider, [row({ id: gap.id, provider: gap.provider })], new Map(), today)[0].contextWindow, gap.context);
  assert.equal(catalogListing(gap.provider, [row({ id: gap.id, provider: gap.provider, contextWindow: 123 })], new Map(), today)[0].contextWindow, 123);
  const over = MODEL_HISTORY.find((m) => !m.name && m.retired && m.retired <= today)!;
  const [ended] = catalogListing(over.provider, [row({ id: over.id, provider: over.provider })], new Map(), today);
  assert.deepEqual([ended.available, ended.status], [false, lifecycleLabel(lifecycle(over, today))]);
  // Nothing polled at all: the older models are still there, each with its own state.
  const alone = catalogListing("openai", [], new Map(), today);
  assert.deepEqual(alone.map((m) => m.id), MODEL_HISTORY.filter((m) => m.provider === "openai" && m.name).map((m) => m.id));
  for (const m of alone) { const own = historyFor(m.id)!; assert.equal(m.available, lifecycle(own, today).available && releaseWord(own, today) === "Released", m.id); }
  const [unknown] = catalogListing("openai", [row({ id: "not-recorded" })], new Map(), today);
  assert.deepEqual([unknown.releasedOn, unknown.available, unknown.status], [null, true, null]);
  for (const provider of PROVIDERS) {
    const rows = catalog.filter((m) => m.provider === provider).map((m) => row({ id: m.id, displayName: m.name, provider }));
    const listing = catalogListing(provider, rows, new Map(), today), ids = listing.map((m) => m.id);
    assert.equal(new Set(ids).size, ids.length);
    assert.equal(listing.length, rows.length + MODEL_HISTORY.filter((m) => m.provider === provider && m.name).length);
    assert.ok(listing.every((m) => m.provider === provider));
  }
});

/** Every model as /history and the home chart get it, from the saved catalog and the real files. */
const listings = PROVIDERS.flatMap((provider) => catalogListing(provider, catalog.filter((m) => m.provider === provider).map((m) => row({ id: m.id, displayName: m.name, provider })), new Map(), today));

test("an ID that only points at another model is listed and marked, and counted nowhere", () => {
  const aliases = MODEL_HISTORY.filter((m) => m.aliasOf);
  assert.ok(aliases.length > 0);
  for (const m of aliases) {
    // It leads to a model that is on record itself, of the same lab, in one step.
    const target = historyFor(m.aliasOf!, m.provider);
    assert.ok(target && target.id === m.aliasOf && !target.aliasOf, `${m.id} -> ${m.aliasOf}`);
    const own = listings.find((one) => one.id === m.id)!;
    assert.equal(own.aliasOf, m.aliasOf);
    assert.ok(own.status!.startsWith(`Alias of ${m.aliasOf}`), own.status!);
  }
  assert.ok(listings.every((one) => !!one.aliasOf === aliases.some((m) => m.id === one.id)));
  const { models } = timeline(listings, today), counted = models.filter(counts);
  assert.equal(models.filter((m) => m.alias).length, aliases.length);
  assert.equal(counted.length, models.length - aliases.length - models.filter((m) => m.announced).length);
  assert.equal(byYear(models, 2026).reduce((sum, year) => sum + year.count, 0), counted.length);
  // The catalog table gives such an ID a row too, and says so beside its total.
  const table = renderToStaticMarkup(createElement(ModelTable, { models: listings.filter((one) => one.id === aliases[0].id || one.id === aliases[0].aliasOf) }));
  assert.ok(table.includes("Showing 1 of 1 models and 1 alias<"), table.match(/Showing[^<]*/)?.[0]);
});

test("the rings of the real list are the numbers each lab reached, one after the other", () => {
  const { models } = timeline(listings, today);
  for (const provider of PROVIDERS) {
    const rings = landmarks(models.filter((m) => m.provider === provider)).map((ring) => ring.name);
    assert.ok(rings.length >= 4, provider);
    assert.deepEqual(rings.map((name) => parseInt(name.match(/\d+/)![0], 10)), rings.map((_, i) => i + 1), rings.join(", "));
  }
});

test("the page and the document leave out the same groups", () => {
  const section = readFileSync("docs/model-history.md", "utf8").split("\nLeft out on purpose")[1].split("\n## ")[0];
  assert.deepEqual([...section.matchAll(/^- \*\*([\s\S]+?)\*\*/gm)].map((match) => match[1].replace(/\s+/g, " ")), [...LEFT_OUT]);
  assert.equal(section.match(/^- /gm)!.length, LEFT_OUT.length, "a group without its words for the page");
  assert.match(readFileSync("src/app/history/page.tsx", "utf8"), /Left out on purpose: \{LEFT_OUT\.join\("; "\)\}\./);
  // An ID named as left out is not on record.
  for (const id of ["claude-1.3", "gpt-5-search-api", "gpt-5.3-codex-spark"]) { assert.ok(LEFT_OUT.some((group) => group.toLowerCase().includes(id)), id); assert.equal(historyFor(id), null, id); }
});

test("the table sorts by release, falls back to the first tracked day, and filters by availability", () => {
  const listed = (id: string, releasedOn: string | null, available: boolean, firstSeenAt: Date | null = null) => ({ id, displayName: id, provider: "openai", capabilities: null, contextWindow: null, firstSeenAt, releasedOn, available, apiId: id === "old" ? null : id === "month" ? "month-1.2" : id, status: available ? null : "Retired 1 Jan 2025" });
  const models = [listed("old", "2023-03-14", false), listed("tracked-only", null, true, new Date("2026-04-19T00:00:00Z")), listed("new", "2026-12-11", true), listed("month", "2026-06", true), listed("undated", null, true)];
  assert.deepEqual(selectModels(models, "", null, "newest").map((m) => m.id), ["new", "month", "tracked-only", "old", "undated"]);
  assert.deepEqual(selectModels(models, "", null, "newest", "ended").map((m) => m.id), ["old"]);
  assert.equal(selectModels(models, "", null, "newest", "available").length, 4);
  const markup = renderToStaticMarkup(createElement(ModelTable, { models }));
  for (const text of ["Retired 1 Jan 2025", "First tracked", 'dateTime="2026-06"', "Not available", "No published API ID", 'aria-label="Copy model ID new"', 'aria-label="Copy model ID month-1.2"']) assert.ok(markup.includes(text), text);
  assert.ok(!markup.includes("Copy model ID old"));
  assert.deepEqual(selectModels(models, "month-1.2", null, "newest").map((m) => m.id), ["month"]);
});

test("the ID shown and copied is the one the provider's API takes", () => {
  const entry = MODEL_HISTORY.find((m) => m.apiId)!;
  assert.ok(entry && entry.apiId !== entry.id);
  // The catalog's ID is only the address of the provider's page, whether or not the row was polled.
  assert.equal(catalogListing(entry.provider, [row({ id: entry.id, provider: entry.provider })], new Map(), today)[0].apiId, entry.apiId);
  assert.equal(publishedId(entry.id, entry, false), entry.apiId);
  // No published ID: nothing to copy, unless the row was polled. Then the ID came from the provider.
  const unpublished = recorded({ idPublished: false });
  assert.deepEqual([publishedId("example", unpublished, false), publishedId("example", unpublished, true)], [null, "example"]);
  assert.deepEqual([publishedId("example", recorded({}), false), publishedId("example", null, true)], ["example", "example"]);
  const alone = MODEL_HISTORY.find((m) => m.name && !m.idPublished)!;
  assert.equal(catalogListing(alone.provider, [], new Map(), today).find((m) => m.id === alone.id)!.apiId, null);
  // Only announced: the list says so beside the date, and does not offer the model as available.
  const early = MODEL_HISTORY.find((m) => m.name && releaseWord(m, today) === "Announced")!;
  const inList = (rows: Model[], stated = new Map<string, string>()) => { const found = catalogListing(early.provider, rows, stated, today).find((m) => m.id === early.id)!; return [found.status, found.available]; };
  const listedRow = row({ id: early.id, provider: early.provider });
  assert.deepEqual([inList([]), inList([listedRow]), inList([listedRow], new Map([[early.id, "2026-12-24"]]))], [["Announced", false], ["Announced", true], [null, true]]);
  const table = renderToStaticMarkup(createElement(ModelTable, { models: catalogListing(early.provider, [], new Map(), today).filter((m) => m.id === early.id) }));
  assert.ok(!table.includes("Released <time") && table.includes(">Announced<"));
});

test("Compare takes every ID a model page answers to, and selects the model once", () => {
  const tracked = trackedModels(directory, null, [], today);
  const pick = (...ids: string[]) => { const { selected, unresolved } = selectTracked(tracked, ids.join(",")); return [selected.map((m) => m.id), unresolved]; };
  const aliased = MODEL_HISTORY.filter((m) => m.aliases.length);
  assert.ok(aliased.some((m) => m.apiId) && aliased.some((m) => m.name));
  for (const entry of aliased) for (const id of [entry.id, ...entry.aliases]) {
    const [[found, ...rest], unresolved] = pick(id);
    assert.ok([entry.id, ...entry.aliases].includes(found), id); assert.deepEqual([rest, unresolved], [[], []], id);
    // The picker finds it by that ID too.
    assert.ok(matchingOptions(tracked.options, id.toUpperCase(), []).some((o) => o.id === found), id);
  }
  const { id, aliases: [other] } = aliased.find((m) => m.name)!, plain = catalog.find((m) => !historyFor(m.id)?.aliases.length)!.id;
  assert.deepEqual(pick(other, plain, id, "not-a-model"), [[id, plain], ["not-a-model"]]);
  // An ID that is tracked itself is never swapped for another one of the same model.
  const both = trackedModels([...directory, { id: other, name: "Other", provider: historyFor(id)!.provider, firstSeenAt: "" }], null, [], today);
  assert.deepEqual(selectTracked(both, other).selected.map((m) => m.id), [other]);
  // Four models fit, however many IDs name them, and an unknown ID takes no place.
  const four = catalog.filter((m) => !historyFor(m.id)?.aliases.length).slice(0, 4).map((m) => m.id);
  assert.deepEqual(pick(id, other, "not-a-model", ...four), [[id, ...four.slice(0, 3)], ["not-a-model"]]);
  // Without a catalog nothing is known to be tracked, so nothing is guessed.
  assert.deepEqual(selectTracked(trackedModels(null, null, [], today), other).unresolved, [other]);
});

test("two models with one name are told apart by their IDs", () => {
  assert.deepEqual(distinctNames([{ id: "a", name: "Same" }, { id: "b", name: "Same" }, { id: "c", name: "Other" }]).map((m) => m.name), ["Same (a)", "Same (b)", "Other"]);
  const tracked = trackedModels(directory, null, [], today);
  const [a, b] = catalog.flatMap((m, i) => { const twin = catalog.slice(i + 1).find((o) => o.name === m.name); return twin ? [m, twin] : []; });
  assert.deepEqual(selectTracked(tracked, `${a.id},${b.id}`).selected.map((m) => m.name), [`${a.name} (${a.id})`, `${b.name} (${b.id})`]);
  assert.equal(selectTracked(tracked, a.id).selected[0].name, a.name);
  // The picker lists both, so there each always carries its ID.
  assert.equal(new Set(tracked.options.map((o) => o.name)).size, tracked.options.length);
});

test("the picker says what there is to compare, and counts results outside the main set", () => {
  assert.equal(optionNote({ coverage: 3, other: 2, ended: false }, 4), "3 of 4 main benchmarks");
  assert.equal(optionNote({ coverage: 0, other: 2, ended: true }, 4), "Not available · 2 other benchmarks");
  assert.equal(optionNote({ coverage: 0, other: 1, ended: false }, 4), "1 other benchmark");
  assert.equal(optionNote({ coverage: 0, other: 0, ended: true }, 4), "Not available · No scores found");
  assert.equal(optionNote({ coverage: 0, other: 0, ended: false }, 4), "No scores found yet");
  // Results that could not be read say nothing about a model.
  assert.deepEqual([true, false].map((ended) => optionNote({ coverage: 0, other: 0, ended }, null)), ["Not available", ""]);
  const option = (id: string, values: object) => ({ id, name: id, provider: "openai" as const, lab: "OpenAI", aliases: [], coverage: 0, other: 0, pick: false, ended: false, ...values });
  const options = [option("none", {}), option("ended", { ended: true, coverage: 4 }), option("some", { other: 1 }), option("main", { coverage: 1 }), option("pick", { pick: true })];
  assert.deepEqual(matchingOptions(options, "", ["none"]).map((o) => o.id), ["pick", "main", "some", "ended"]);
});

test("Compare shows what a recorded model's own page shows, and never calls it pending", () => {
  const own = { id: "example", name: "Example", provider: "openai" as const };
  const entry = recorded({ context: 8192, priceIn: 30, priceOut: 60, retired: "2026-10-23", sources: [{ label: "A", url: "https://example.com/" }] });
  const view = recordedView(own, null, entry, today), lane = boardRow(view, today);
  const cells = Object.fromEntries(comparisonRows([view]).map(({ label, cells: [cell] }) => [label, cell.text]));
  assert.deepEqual(cells, { Inputs: "Not recorded", "Native output": "Not recorded", "Context budget": "8,192 tokens", "Maximum output": "Not recorded", "Reasoning controls": "Not recorded",
    "Standard price": "$30 input / $60 output per 1M tokens", "Pricing conditions": "Not recorded", "API access": "Not recorded", Availability: "Retired 23 Oct 2026 · released 2 Jan 2024" });
  // The words that say when the price applied stand beside it, and only there.
  assert.deepEqual(comparisonRows([view]).filter(({ cells: [cell] }) => cell.dated).map(({ label }) => label), ["Standard price"]);
  assert.deepEqual([lane.price.parts, lane.price.caveat, lane.context.text, lane.rates?.input, lane.rates?.output], [["$30", "$60"], "Price when last listed", "8.2K", 30, 60]);
  assert.deepEqual([view.sources, view.checkedAt], [entry.sources, null]);
  // Conditions belong to the recorded price, and an announced change is named until its day.
  const next = recorded({ priceIn: 1, priceOut: 2, priceNote: "Text only", nextPrice: { from: "2027-01-01", in: 3, out: 4 } });
  assert.deepEqual([recordedView(own, null, next, today).price.dated, recordedView(own, null, next, today).price.conditions], ["Price on 25 Dec 2026, with conditions", "Text only. From 1 Jan 2027: $3 input / $4 output."]);
  assert.deepEqual([recordedView(own, null, next, "2027-01-01").price.output, recordedView(own, null, next, "2027-01-01").price.conditions], ["$4", "Text only."]);
  // A polled row wins, half a price stays half, and nothing at all is said to be missing.
  const polled = (values: Partial<Model>) => ({ ...row(values), provider: "openai" as const });
  const half = recordedView(own, polled({ pricingOut: "8.0000", contextWindow: 123 }), entry, today);
  assert.deepEqual([half.price.text, boardRow(half, today).price.parts, boardRow(half, today).rates, half.fields.context.text], ["Input not reported / $8 output per 1M tokens", null, null, "123 tokens"]);
  // The catalog holds two rates and no terms, so nothing here may read as "no conditions".
  assert.equal(half.price.conditions, "Not recorded. Check the official documentation for other rates.");
  assert.equal(recordedView(own, polled({ pricingIn: "1", pricingOut: "2" }), next, today).price.conditions, "From 1 Jan 2027: $3 input / $4 output. Check the official documentation for other rates.");
  // Capabilities on the model's page are not "not recorded", but they are no full list either.
  // Each row points there only when the page names something for that row.
  const rowsWith = (...keys: string[]) => { const { inputs, outputs, reasoning } = recordedView(own, polled({ capabilities: Object.fromEntries(keys.map((key) => [key, true])) }), entry, today).fields; return [inputs.text, outputs.text, reasoning.text]; };
  assert.deepEqual(rowsWith("documented", "batchApi"), ["Not recorded", "Not recorded", "Not recorded"]);
  assert.deepEqual(rowsWith("vision"), ["See the model’s page", "Not recorded", "Not recorded"]);
  assert.deepEqual(rowsWith("audioGeneration", "adaptiveThinking"), ["Not recorded", "See the model’s page", "See the model’s page"]);
  const bare = recordedView(own, polled({}), null, today);
  assert.deepEqual([boardRow(bare, today).price.text, boardRow(bare, today).context.text, bare.fields.availability.text, bare.price.conditions], ["Not recorded", "Not recorded", "Not recorded", null]);
  assert.ok(comparisonRows([view, half, bare]).every(({ cells: all }) => all.every((cell) => cell.text !== "Pending verification" && cell.state !== "verified")));
  // Who can use it, and the earliest end the provider names.
  const access = (values: Partial<ModelHistory>) => recordedView(own, null, recorded(values), today).fields.access.text;
  assert.deepEqual([access({ inApi: false, idPublished: false }), access({ idPublished: false }), access({ idPublished: false, access: "By invitation" }), access({})], ["Never in the API", "No published API ID", "By invitation", "Not recorded"]);
  const status = (values: Partial<ModelHistory>) => recordedView(own, null, recorded(values), today).fields.availability.text;
  assert.equal(status({ earliestShutdown: "2027-05-07" }), "Released 2 Jan 2024 · may shut down from 7 May 2027");
  assert.equal(status({ independentDate: true }), "Released 2 Jan 2024, as dated by Epoch AI");
  // Without a recorded ID the date is an announcement, also after the ID was polled, until the model has ended.
  assert.equal(status({ idPublished: false }), "Announced 2 Jan 2024");
  assert.deepEqual([{}, { idPublished: false, undated: "ended" as const }, { inApi: false, idPublished: false }].map((values) => releaseWord(recorded(values), today)), ["Released", "Released", "Released"]);
  const appeared = recordedView(own, polled({}), recorded({ idPublished: false }), today).fields;
  assert.deepEqual([appeared.access.text, appeared.availability.text], ["Not recorded", "Announced 2 Jan 2024"]);
  // The provider's own page is linked while there is one.
  assert.equal(recordedSources(polled({}), entry).official, true);
  assert.deepEqual(recordedSources(polled({}), { ...entry, pageGone: true }), { official: false, sources: entry.sources });
  assert.equal(recordedSources(polled({}), { ...entry, pageGone: true }, "https://example.com/stored").sources[0].url, "https://example.com/stored");
  for (const m of MODEL_HISTORY) { const v = recordedView({ id: m.id, name: m.name ?? m.id, provider: m.provider }, null, m, today); assert.equal(v.price.input !== null, m.priceIn !== null, m.id); assert.ok(!v.price.conditions?.includes(".."), m.id); }
});

test("equal values are no difference, whether checked or recorded", () => {
  const own = { id: "example", name: "Example", provider: "openai" as const };
  const older = recordedView(own, null, recorded({ context: 1000, priceIn: 1, priceOut: 2 }), today);
  const checked: ModelView = { ...older, fields: { ...older.fields, context: { ...older.fields.context, state: "verified", dated: "verified 3 Dec 2026" } }, price: { ...older.price, state: "verified", dated: "verified 3 Dec 2026" } };
  const differing = differingRows(comparisonRows([checked, older])).map((r) => r.label);
  assert.ok(!differing.includes("Context budget"));
  assert.ok(differing.includes("Standard price"), "the words beside a recorded price are a difference");
  // A price without recorded terms and no price at all both read "Not recorded".
  const priced = comparisonRows([older, recordedView(own, null, recorded({}), today)]);
  assert.deepEqual(priced.find((r) => r.label === "Pricing conditions")!.cells.map((c) => c.text), ["Not recorded", "Not recorded"]);
  assert.ok(!differingRows(priced).some((r) => r.label === "Pricing conditions"));
});

test("a price lane keeps the long-prompt rates and says what is not known about the context", () => {
  const own = { id: "example", name: "Example", provider: "openai" as const };
  const view = recordedView(own, null, recorded({ priceIn: 1, priceOut: 2 }), today);
  const lane = (model: ModelView) => renderToStaticMarkup(createElement(PriceLanes, { models: [model], asOf: today }));
  assert.ok(lane(view).includes("Price on 25 Dec 2026 · Context not recorded"));
  const long = { ...view, values: { ...view.values, pricing: { ...view.values.pricing!, longContext: { above: 272000, inputMultiplier: 2, outputMultiplier: 1.5 } } } };
  assert.ok(lane(long).includes("Context not recorded, higher above 272K"));
  assert.ok(lane(recordedView(own, null, recorded({}), today)).includes(">Not recorded</span>"));
});

test("a note that limits who can use a model comes with the access Compare shows", () => {
  const limited = MODEL_HISTORY.filter((m) => /only for|limited|invitation|approved|did not offer|will be able to/i.test(m.note ?? ""));
  assert.ok(limited.length >= 8);
  assert.deepEqual(limited.filter((m) => !m.access).map((m) => m.id), []);
});

test("Compare offers recorded models only next to a catalog that was read, and marks the ended ones", () => {
  const { options } = trackedModels(directory, null, [], today);
  assert.equal(options.length, catalog.length + MODEL_HISTORY.filter((m) => m.name).length);
  const ended = options.filter((o) => o.ended).map((o) => o.id);
  const over = options.filter((o) => { const entry = historyFor(o.id, o.provider); return entry && !lifecycle(entry, today).available; }).map((o) => o.id);
  assert.deepEqual(ended.sort(), over.sort());
  assert.ok(catalog.some((m) => ended.includes(m.id)) && MODEL_HISTORY.some((m) => m.name && ended.includes(m.id)));
  assert.deepEqual(trackedModels(null, null, [], today).options, []);
});
