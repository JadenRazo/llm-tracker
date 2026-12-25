// Recorded release and retirement facts: valid, complete against the catalog,
// and unable to change what the pollers and benchmarks already say.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ModelTable } from "@/components/model-table";
import { resultsByModel, type ComparedModel } from "@/lib/benchmarks/compare";
import { parseArcPrize, parseEpochArchive } from "@/lib/benchmarks/feeds";
import { trackedModels } from "@/lib/benchmarks/view";
import type { Model } from "@/lib/db/schema";
import { selectModels } from "@/lib/model-catalog";
import { CATALOG_MODEL_ID } from "@/lib/model-directory";
import { HISTORY_FILES, MODEL_HISTORY, absentModels, catalogListing, formatRelease, historyFileSchema, historyFor, lifecycle, lifecycleLabel, recordedPrice } from "@/lib/model-history";
import { PROVIDERS } from "@/lib/providers";

// Every model the live catalog listed on the day the history was recorded.
const catalog = JSON.parse(readFileSync("scripts/fixtures/model-history/catalog-2026-12-25.json", "utf8")) as ComparedModel[];
const directory = catalog.map((m) => ({ ...m, firstSeenAt: "2026-12-25T00:00:00.000Z" }));
const today = "2026-12-25";

/** Catalog models whose provider publishes no dated release notice. Nothing is guessed for them. */
const UNDATED = ["daybreak-blue-latest", "daybreak-red-latest", "gpt-4o-transcribe-diarize"];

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
    assert.ok(m.released <= m.checkedOn, `${m.id} released after it was recorded`);
    if (m.deprecated) assert.ok(m.released <= m.deprecated && m.deprecated <= m.checkedOn, `${m.id} deprecated`);
    if (m.retired) assert.ok((m.deprecated ?? m.released) <= m.retired, `${m.id} retired`);
    assert.equal(m.priceIn === null, m.priceOut === null, `${m.id} has half a price`);
    if (m.nextPrice) assert.ok(m.nextPrice.from > m.released, m.id);
  }
});

test("every catalog model has a recorded release, except the ones without a dated notice", () => {
  assert.deepEqual(catalog.filter((m) => !historyFor(m.id)).map((m) => m.id).sort(), UNDATED);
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
  const before = resultsByModel(rows, catalog), after = trackedModels(directory, null, rows, today).byModel;
  assert.ok(before.size > 30);
  for (const [id, results] of before) assert.deepEqual(after.get(id), results, id);
  // Results published for retired models now have a model to belong to.
  const gained = [...after.keys()].filter((id) => !before.has(id));
  assert.ok(gained.length >= 10, gained.join(", "));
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
  assert.deepEqual([recordedPrice(priced, today), recordedPrice(priced, "2027-01-01")], [{ input: 1, output: 2 }, { input: 3, output: 4 }]);
});

const row = (values: Partial<Model>): Model => ({ id: "example", displayName: "Example", provider: "openai", firstSeenAt: new Date("2026-04-19T00:00:00Z"), lastSeenAt: new Date("2026-12-25T00:00:00Z"), contextWindow: null, maxOutput: null, pricingIn: null, pricingOut: null, capabilities: {}, ...values });

test("the listing keeps polled values, fills only gaps, and prefers the lineup's release date", () => {
  const recorded = MODEL_HISTORY.find((m) => m.provider === "openai" && !m.name)!;
  const [kept] = catalogListing("openai", [row({ id: recorded.id, contextWindow: 123 })], new Map(), today);
  assert.deepEqual([kept.contextWindow, kept.releasedOn, kept.displayName], [123, recorded.released, "Example"]);
  assert.equal(catalogListing("openai", [row({ id: recorded.id })], new Map([[recorded.id, "2020-01-02"]]), today)[0].releasedOn, "2020-01-02");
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

test("the table sorts by release, falls back to the first tracked day, and filters by availability", () => {
  const listed = (id: string, releasedOn: string | null, available: boolean, firstSeenAt: Date | null = null) => ({ id, displayName: id, provider: "openai", capabilities: null, contextWindow: null, firstSeenAt, releasedOn, available, inApi: true, status: available ? null : "Retired 1 Jan 2025" });
  const models = [listed("old", "2023-03-14", false), listed("tracked-only", null, true, new Date("2026-04-19T00:00:00Z")), listed("new", "2026-12-11", true), listed("month", "2026-06", true), listed("undated", null, true)];
  assert.deepEqual(selectModels(models, "", null, "newest").map((m) => m.id), ["new", "month", "tracked-only", "old", "undated"]);
  assert.deepEqual(selectModels(models, "", null, "newest", "ended").map((m) => m.id), ["old"]);
  assert.equal(selectModels(models, "", null, "newest", "available").length, 4);
  const markup = renderToStaticMarkup(createElement(ModelTable, { models }));
  for (const text of ["Retired 1 Jan 2025", "First tracked", 'dateTime="2026-06"', "Not available"]) assert.ok(markup.includes(text), text);
});

test("Compare offers recorded models only next to a catalog that was read, and marks the ended ones", () => {
  const { options } = trackedModels(directory, null, [], today);
  assert.equal(options.length, catalog.length + MODEL_HISTORY.filter((m) => m.name).length);
  const ended = options.filter((o) => o.ended).map((o) => o.id);
  assert.ok(ended.length > 30);
  for (const id of ended) assert.equal(lifecycle(historyFor(id)!, today).available, false, id);
  assert.deepEqual(trackedModels(null, null, [], today).options, []);
});
