import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { openaiAdapter as adapter, releaseDates } from "@/lib/lineup/providers/openai";
import { buildLineup, assertUsableLineup, confirmModels, type PreviousLineup } from "@/lib/lineup/rules";
import { enrichFields, fieldDisplay } from "@/lib/lineup/merge";
import { FIELD_NAMES, type DetailContext, type DiscoveredModel, type FieldName, type FieldValues, type ProfileFields } from "@/lib/lineup/types";

// Captured 2026-12-12 from developers.openai.com (complete Markdown bodies).
const fixture = (name: string) => readFileSync(`scripts/fixtures/lineup/openai/${name}`, "utf8");
const DOCS = "https://developers.openai.com/api/docs/";
const LINEUP = `${DOCS}models.md`, CATALOG = `${DOCS}models/all.md`, CHANGELOG = `${DOCS}changelog.md`, DEPRECATIONS = `${DOCS}deprecations.md`, FILE_INPUTS = `${DOCS}guides/file-inputs.md`;
const page = (id: string) => `${DOCS}models/${id}.md`;
const TODAY = ["gpt-6.3-astra", "gpt-6.2-sol", "gpt-6.1-terra", "gpt-6-luna"];
const today = (): Record<string, string> => ({
  [LINEUP]: fixture("models.md"), [CATALOG]: fixture("all.md"), [CHANGELOG]: fixture("changelog.md"), [DEPRECATIONS]: fixture("deprecations.md"), [FILE_INPUTS]: fixture("file-inputs.md"),
  ...Object.fromEntries(TODAY.map((id) => [page(id), fixture(`${id}.md`)])),
});
const seen = "2026-12-12T00:00:00.000Z", t1 = "2026-12-12T01:00:00.000Z", t2 = "2026-12-12T03:00:00.000Z";
const discover = (docs: Record<string, string>) => adapter.discover((url) => docs[url] ?? null, seen);
/** Discovery, then confirmation from the documents each model names, then the lineup rule. */
const lineupFor = (docs: Record<string, string>, previous: PreviousLineup | null = null) => {
  const result = discover(docs);
  const permitted = new Set(result.models.flatMap((m) => adapter.confirmationDocuments(m)));
  assert.ok([...permitted].every(adapter.allowed));
  const confirmed = confirmModels(adapter, result, (url) => { if (!permitted.has(url) || docs[url] === undefined) throw new Error(`not fetched: ${url}`); return docs[url]; }, previous);
  return { result, confirmed, lineup: buildLineup(result, adapter.allowed, confirmed, previous) };
};
const lineupOf = (docs: Record<string, string>) => { const { lineup } = lineupFor(docs); assertUsableLineup(lineup); return lineup; };
const enrich = (model: DiscoveredModel, docs: Record<string, string>, previous: ProfileFields = {}, now = t1) => {
  const urls = adapter.detailDocuments(model);
  assert.ok(urls.length <= 4 && urls[0] === model.url && urls.every(adapter.allowed));
  return enrichFields(adapter, { model, doc: (url) => { if (!urls.includes(url) || docs[url] === undefined) throw new Error(`not fetched: ${url}`); return docs[url]; } }, previous, now);
};
const replaced = (text: string, from: string, to: string) => { assert.ok(text.includes(from), `fixture lacks: ${from}`); return text.replace(from, to); };
const verifiedExcept = (fields: ProfileFields, pending: FieldName[]) => {
  for (const name of FIELD_NAMES) assert.equal(fieldDisplay(fields[name]), pending.includes(name) ? "pending" : "verified", name);
};
const heldEntriesOf = (lineup: { excluded: { id: string; held: boolean }[] }) => lineup.excluded.filter((e) => e.held).map((e) => e.id);
const literal = (s: string) => s.replace(/[.*+?^$(){}|[\]\\]/g, "\\$&");

// An invented model listed first, in the provider's real formats.
const NOVA_ENTRY = "- [GPT-7 Nova](/api/docs/models/gpt-7-nova.md): Our new flagship for long-running research and engineering work.\n";
const NOVA_RELEASE = "## December, 2026\n\n### Dec 12\n\nFeature · Model: gpt-7-nova · API: v1/responses\n\nReleased [GPT-7 Nova](https://developers.openai.com/api/docs/models/gpt-7-nova) in the Responses API.\n\n";
const withNova = (over: { entry?: string; catalogEntry?: string; page?: string | null } = {}) => {
  const docs: Record<string, string> = { ...today(),
    [LINEUP]: replaced(fixture("models-invented.md"), NOVA_ENTRY, over.entry ?? NOVA_ENTRY),
    [CATALOG]: replaced(fixture("all-invented.md"), NOVA_ENTRY, over.catalogEntry ?? NOVA_ENTRY),
    [CHANGELOG]: replaced(fixture("changelog.md"), "## December, 2026\n\n", NOVA_RELEASE),
  };
  if (over.page !== null) docs[page("gpt-7-nova")] = over.page ?? fixture("gpt-7-nova.md");
  return docs;
};

const NOTE = "Standard text-token rates.";
const EXPECTED: Record<string, Record<FieldName, unknown>> = {
  "gpt-6.3-astra": {
    inputs: ["text", "image", "audio", "pdf"], outputs: ["text"], context: { tokens: 1_050_000, kind: "total", maxInput: 922_000 }, output: { tokens: 128_000 },
    reasoning: { levels: ["low", "medium", "high", "xhigh", "max"], mode: "Reasoning supported", default: null },
    pricing: { input: 8, output: 40, cachedInput: 0.4, changes: [], longContext: { above: 272_000, input: 16, output: 60, cachedInput: 0.8 }, note: `${NOTE} Caching, Batch and Fast mode have separate rates, as do tools.` },
    access: "OpenAI API: Chat Completions, Responses, Batch", availability: { status: "active", releasedOn: "2026-12-11", retiresOn: null },
  },
  "gpt-6.2-sol": {
    inputs: ["text", "image", "pdf"], outputs: ["text"], context: { tokens: 1_050_000, kind: "total", maxInput: 922_000 }, output: { tokens: 128_000 },
    // The page lists no effort levels (it only says "none" is rejected): levels are not stated, not guessed.
    reasoning: { levels: null, mode: "Reasoning supported", default: null },
    pricing: { input: 2, output: 10, cachedInput: 0.1, changes: [], longContext: { above: 272_000, inputMultiplier: 2, outputMultiplier: 1.5, cachedInputMultiplier: 2 }, note: `${NOTE} Caching, Batch, Fast mode and Ultrafast have separate rates, as do tools.` },
    access: "OpenAI API: Chat Completions, Responses, Batch", availability: { status: "active", releasedOn: "2026-11-17", retiresOn: null },
  },
  "gpt-6.1-terra": {
    inputs: ["text", "image", "pdf"], outputs: ["text"], context: { tokens: 1_050_000, kind: "total", maxInput: 922_000 }, output: { tokens: 128_000 },
    reasoning: { levels: ["none", "low", "medium", "high", "xhigh", "max"], mode: "Reasoning supported", default: "medium" },
    pricing: { input: 1, output: 5, cachedInput: 0.05, changes: [], longContext: { above: 272_000, inputMultiplier: 2, outputMultiplier: 1.5, cachedInputMultiplier: 2 }, note: `${NOTE} Caching, Batch, Flex and Fast mode have separate rates, as do tools. Regional processing adds a 10% premium where available.` },
    access: "OpenAI API: Chat Completions, Responses, Batch", availability: { status: "active", releasedOn: "2026-10-26", retiresOn: null },
  },
  "gpt-6-luna": {
    inputs: ["text", "image", "pdf"], outputs: ["text"], context: { tokens: 1_050_000, kind: "total", maxInput: 922_000 }, output: { tokens: 128_000 },
    reasoning: { levels: ["none", "low", "medium", "high", "xhigh", "max"], mode: "Reasoning supported", default: "medium" },
    pricing: { input: 0.1, output: 0.5, cachedInput: 0.01, changes: [], longContext: { above: 272_000, inputMultiplier: 2, outputMultiplier: 1.5, cachedInputMultiplier: 2 }, note: `${NOTE} Caching, Batch, Flex and Fast mode have separate rates, as do tools. Regional processing adds a 10% premium where available.` },
    access: "OpenAI API: Chat Completions, Responses, Batch", availability: { status: "active", releasedOn: "2026-09-22", retiresOn: null },
  },
};

test("today's documents: discovery states nothing positive, the pages confirm the lineup and flagship, every field verified", () => {
  const docs = today(), { result, confirmed } = lineupFor(docs), lineup = lineupOf(docs);
  assert.deepEqual(result.models.map((m) => [m.id, m.name, m.position, m.lifecycle, m.modelClass, m.releasedOn]), [
    ["gpt-6.3-astra", "GPT-6.3 Astra", 0, "unknown", "unknown", null], ["gpt-6.2-sol", "GPT-6.2 Sol", 1, "unknown", "unknown", null],
    ["gpt-6.1-terra", "GPT-6.1 Terra", 2, "unknown", "unknown", null], ["gpt-6-luna", "GPT-6 Luna", 3, "unknown", "unknown", null]]);
  for (const id of TODAY) assert.deepEqual(confirmed.get(id), { lifecycle: "ga", modelClass: "chat" }, id);
  assert.deepEqual(lineup.entries.map((m) => [m.id, m.lifecycle, m.modelClass]), TODAY.map((id) => [id, "ga", "chat"]));
  assert.equal(lineup.flagshipId, "gpt-6.3-astra");
  assert.deepEqual([lineup.excluded, lineup.watch, result.watch], [[], [], []]);
  const astra = result.models[0];
  assert.deepEqual([astra.tagline, astra.url], ["Our flagship model for your hardest projects", page("gpt-6.3-astra")]);
  assert.deepEqual(astra.evidence, [{ kind: "docs-lineup", url: LINEUP, seenAt: seen }]);
  assert.equal(result.models.some((m) => m.undecided), false);
  assert.deepEqual(adapter.confirmationDocuments(astra), [astra.url, DEPRECATIONS]);
  for (const model of lineup.entries) {
    const { fields, errors, identityError } = enrich(model, docs);
    assert.deepEqual([errors, identityError], [[], null], model.id);
    for (const name of FIELD_NAMES) assert.deepEqual(fields[name]?.value, EXPECTED[model.id][name], `${model.id} ${name}`);
    assert.equal(fields.pricing?.sourceUrl, model.url); assert.equal(fields.pricing?.alsoFrom, undefined);
    assert.deepEqual([fields.availability?.sourceUrl, fields.availability?.alsoFrom], [model.url, [DEPRECATIONS, CHANGELOG]]);
    assert.deepEqual([fields.inputs?.sourceUrl, fields.inputs?.alsoFrom], [model.url, [FILE_INPUTS]]);
  }
  // Discovery reads only the lineup and the catalog.
  const fetched: string[] = [];
  adapter.discover((url) => { fetched.push(url); return docs[url] ?? null; }, seen);
  assert.deepEqual([...new Set(fetched)].sort(), [CATALOG, LINEUP].sort());
  assert.deepEqual(adapter.optionalDiscoveryDocuments ?? [], []);
  // Without the changelog only availability is left unverified.
  const noChangelog = enrich(lineup.entries[0], { ...docs, [CHANGELOG]: undefined as unknown as string });
  verifiedExcept(noChangelog.fields, ["availability"]);
  assert.match(noChangelog.fields.availability?.error ?? "", /not fetched/);
  assert.match(enrich(lineup.entries[0], { ...docs, [CHANGELOG]: "# Changelog\n" }).fields.availability?.error ?? "", /No release entry/);
});

test("allowlist: only the official host and the documents the adapter reads", () => {
  for (const url of [LINEUP, CATALOG, CHANGELOG, DEPRECATIONS, FILE_INPUTS, page("gpt-6.3-astra")]) assert.equal(adapter.allowed(url), true, url);
  for (const url of ["http://developers.openai.com/api/docs/models.md", "https://developers.openai.com.evil.test/api/docs/models.md", "https://user:pass@developers.openai.com/api/docs/models.md",
    "https://developers.openai.com:8443/api/docs/models.md", "https://developers.openai.com/api/docs/models.md?x=1", "https://developers.openai.com/api/docs/models.md#featured",
    "https://developers.openai.com/api/docs/models/gpt-6.3-astra", "https://developers.openai.com/api/docs/guides/latest-model.md", "https://developers.openai.com/api/docs/models/../../secret.md",
    "https://platform.openai.com/docs/models.md", "https://127.0.0.1/api/docs/models.md", "not a url"]) assert.equal(adapter.allowed(url), false, url);
  assert.deepEqual(adapter.discoveryDocuments, [LINEUP, CATALOG]);
});

test("invented family: listed first and stated generally available by its own page, it is the flagship", () => {
  const docs = withNova(), lineup = lineupOf(docs);
  assert.deepEqual(lineup.entries.map((m) => m.id), ["gpt-7-nova", ...TODAY]);
  assert.equal(lineup.flagshipId, "gpt-7-nova");
  const nova = lineup.entries[0];
  assert.deepEqual([nova.name, nova.tagline, nova.url, nova.lifecycle, nova.modelClass], ["GPT-7 Nova", "Our new flagship for long-running research and engineering work.", page("gpt-7-nova"), "ga", "chat"]);
  const { fields, errors } = enrich(nova, docs);
  assert.deepEqual(errors, []);
  assert.deepEqual(fields.inputs?.value, ["text", "image", "audio", "video", "pdf"]);
  assert.deepEqual(fields.context?.value, { tokens: 2_000_000, kind: "total", maxInput: 1_800_000 });
  assert.deepEqual(fields.output?.value, { tokens: 256_000 });
  assert.deepEqual(fields.reasoning?.value?.levels, ["low", "medium", "high", "max"]);
  assert.deepEqual([fields.pricing?.value?.input, fields.pricing?.value?.output, fields.pricing?.value?.cachedInput, fields.pricing?.value?.longContext], [12, 48, 0.4, { above: 272_000, input: 24, output: 72, cachedInput: 1.2 }]);
  assert.deepEqual(fields.availability?.value, { status: "active", releasedOn: "2026-12-12", retiresOn: null });
  // Enrichment never accepts another model's page either.
  const swapped = enrich(nova, { ...docs, [page("gpt-7-nova")]: fixture("gpt-6.3-astra.md") });
  assert.match(swapped.identityError ?? "", /title/);
  for (const name of FIELD_NAMES) assert.equal(fieldDisplay(swapped.fields[name]), "pending", name);
});

test("confirmation: a structured preview excludes the model; a status sentence, silence, a missing or a wrong page holds it", () => {
  const novaPage = fixture("gpt-7-nova.md"), banner = "**Latest** · State-of-the-art intelligence";
  const stated = lineupFor(withNova({ page: replaced(novaPage, banner, "**Preview** · State-of-the-art intelligence") })).lineup;
  assert.equal(stated.flagshipId, "gpt-6.3-astra");
  assert.deepEqual(stated.excluded, [{ id: "gpt-7-nova", name: "GPT-7 Nova", reason: "Provider marks it preview", held: false, position: 0 }]);
  const variants: [string, string | null, RegExp][] = [
    // The reviewer's sentences: free prose that states the model's own status or access is held, quoted.
    ["access sentence", replaced(novaPage, "## Model details", "GPT-7 Nova is available only to verified organizations.\n\n## Model details"), /own status or access: "GPT-7 Nova is available only to verified organizations\."/],
    ["status sentence without the name", replaced(novaPage, "## Model details", "It is currently in preview.\n\n## Model details"), /own status or access: "It is currently in preview\."/],
    ["research preview sentence", replaced(novaPage, "## Model details", "GPT-7 Nova is in research preview.\n\n## Model details"), /research preview/],
    // A "Status:" line is not the status field (the banner is): it holds, it does not exclude.
    ["status line", replaced(novaPage, "## Model details", "Status: Preview\n\n## Model details"), /status or access as: "Status: Preview"/],
    ["approval", replaced(novaPage, "## Model details", "Using GPT-7 Nova requires approval.\n\n## Model details"), /requires approval/],
    ["lifecycle word in the banner", replaced(novaPage, banner, "**Latest** · Research preview"), /title or banner: "\*\*Latest\*\* . Research preview"/],
    ["silent", novaPage.replace(banner + "\n", ""), /no status banner/],
    ["unreviewed banner", replaced(novaPage, banner, "**Spotlight** · State-of-the-art intelligence"), /Unreviewed model page banner: Spotlight/],
    ["missing", null, /could not confirm it: not fetched/],
    ["another model's page", fixture("gpt-6.3-astra.md"), /could not confirm it: Model page title/],
  ];
  for (const [kind, body, reason] of variants) {
    const { lineup } = lineupFor(withNova({ page: body }));
    assert.equal(lineup.flagshipId, "gpt-6.3-astra", kind);
    assert.deepEqual(lineup.entries.map((m) => m.id), TODAY, kind);
    assert.equal(lineup.excluded.length, 1, kind);
    assert.deepEqual([lineup.excluded[0].id, lineup.excluded[0].held], ["gpt-7-nova", true], kind);
    assert.match(lineup.excluded[0].reason, reason, kind);
  }
  // Availability and access read the page the same way.
  const astra = lineupOf(today()).entries[0], astraPage = fixture("gpt-6.3-astra.md");
  const preview = enrich(astra, { ...today(), [page("gpt-6.3-astra")]: replaced(astraPage, "**Latest** ·", "**Preview** ·") });
  assert.equal(preview.fields.availability?.value?.status, "preview");
  const silent = enrich(astra, { ...today(), [page("gpt-6.3-astra")]: replaced(astraPage, "**Latest** · State-of-the-art intelligence\n", "") });
  assert.match(silent.fields.availability?.error ?? "", /no status banner/);
  const restricted = enrich(astra, { ...today(), [page("gpt-6.3-astra")]: replaced(astraPage, "## Model details", "GPT-6.3 Astra is available only to verified organizations.\n\n## Model details") });
  verifiedExcept(restricted.fields, ["access", "availability"]);
  assert.equal(restricted.fields.access?.error, restricted.fields.availability?.error);
  const output = lineupFor(withNova({ page: replaced(novaPage, "- Output modalities: text", "- Output modalities: image") })).lineup;
  assert.deepEqual(output.excluded.map((e) => [e.id, e.held, e.reason]), [["gpt-7-nova", false, "Not a general text model"]]);
});

test("ordinary prose with lifecycle words is not a statement: today's flagship stays published", () => {
  const astraPage = fixture("gpt-6.3-astra.md");
  for (const [from, to] of [
    ["GPT-6.3 Astra supports [Fast mode](/api/docs/guides/fast-mode) but doesn’t support Ultrafast mode.", "GPT-6.3 Astra supports [Fast mode](/api/docs/guides/fast-mode) and Ultrafast mode in beta."],
    ["GPT-6.3 Astra is a reasoning model for complex coding, visual design, and research.", "GPT-6.3 Astra is a reasoning model for complex coding, visual design, research, and migrating legacy systems."],
  ]) {
    const docs = { ...today(), [page("gpt-6.3-astra")]: replaced(astraPage, from, to) };
    const { lineup } = lineupFor(docs);
    assert.deepEqual([lineup.flagshipId, lineup.entries.map((m) => m.id), lineup.excluded], ["gpt-6.3-astra", TODAY, []], to);
    assert.deepEqual(enrich(lineup.entries[0], docs).errors, [], to);
  }
  // Luna's page already says "in public beta" about a feature, and stays published.
  assert.ok(fixture("gpt-6-luna.md").includes("in public beta"));
});

test("listing wording the code cannot settle holds the model; only the catalog's own annotation is a statement", () => {
  const variants: [string, { entry?: string; catalogEntry?: string; page?: string }][] = [
    ["preview in the name", { entry: "- [GPT-7 Nova (Preview)](/api/docs/models/gpt-7-nova.md): Our new flagship for long-running research and engineering work.\n", page: fixture("gpt-7-nova.md").replace("# GPT-7 Nova\n", "# GPT-7 Nova (Preview)\n") }],
    ["legacy in the description", { entry: "- [GPT-7 Nova](/api/docs/models/gpt-7-nova.md): Legacy. Superseded by newer models.\n" }],
    ["access in the description", { entry: "- [GPT-7 Nova](/api/docs/models/gpt-7-nova.md): Available in limited preview for approved organizations.\n" }],
    ["harmless wording", { entry: "- [GPT-7 Nova](/api/docs/models/gpt-7-nova.md): Built for migrating legacy systems.\n" }],
  ];
  for (const [kind, over] of variants) {
    const { lineup, result } = lineupFor(withNova(over));
    assert.match(result.models[0].undecided ?? "", /Lifecycle or access wording in its listing/, kind);
    assert.equal(lineup.flagshipId, "gpt-6.3-astra", kind);
    assert.deepEqual(lineup.excluded.map((e) => [e.id, e.held]), [["gpt-7-nova", true]], kind);
    // Held, so a flagship change is refused while it is undecided.
    assert.doesNotThrow(() => assertUsableLineup(lineup, { entries: lineupOf(today()).entries, flagshipId: "gpt-6.3-astra" }));
  }
  const annotated = lineupFor(withNova({ catalogEntry: "- [GPT-7 Nova](/api/docs/models/gpt-7-nova.md): Deprecated. Old model.\n" }));
  assert.equal(annotated.result.models[0].lifecycle, "deprecated");
  assert.deepEqual(annotated.lineup.excluded.map((e) => [e.id, e.held, e.reason]), [["gpt-7-nova", false, "Provider marks it deprecated"]]);
});

test("every featured entry is read or held: link forms the page already uses, and unreadable entries", () => {
  for (const entry of [
    "- [GPT-7 Nova](/api/docs/models/gpt-7-nova): Our new flagship for long-running research and engineering work.\n",
    "- [GPT-7 Nova](https://developers.openai.com/api/docs/models/gpt-7-nova.md): Our new flagship for long-running research and engineering work.\n",
    "- **[GPT-7 Nova](/api/docs/models/gpt-7-nova.md)**: Our new flagship for long-running research and engineering work.\n",
    "- [**GPT-7 Nova**](/api/docs/models/gpt-7-nova): Our new flagship for long-running research and engineering work.\n",
  ]) {
    const lineup = lineupOf(withNova({ entry }));
    assert.deepEqual([lineup.flagshipId, lineup.entries[0].name, lineup.entries[0].url], ["gpt-7-nova", "GPT-7 Nova", page("gpt-7-nova")], entry);
  }
  const previous = { entries: lineupOf(today()).entries, flagshipId: "gpt-6.3-astra" };
  for (const [entry, id] of [
    ["- [GPT-7 Nova] (/api/docs/models/gpt-7-nova.md): Our new flagship.\n", "gpt-7-nova"],
    ["- GPT-7 Nova: Our new flagship, coming to the API.\n", "(no model link)"],
    ["- [GPT-7 Nova](/api/docs/models/gpt-7-nova.md?ref=featured): Our new flagship.\n", "gpt-7-nova"],
  ]) {
    const { lineup, result } = lineupFor(withNova({ entry }));
    assert.deepEqual(result.watch.map((w) => [w.id, w.position, w.evidence[0].kind]), [[id, 0, "docs-lineup"]], entry);
    assert.deepEqual(lineup.excluded.map((e) => [e.id, e.held, e.position]), [[id, true, 0]], entry);
    assert.equal(lineup.flagshipId, "gpt-6.3-astra", entry);
    assertUsableLineup(lineup, previous);
  }
});

test("a negative read from anything but the status field never moves today's flagship (with and without a stored lineup)", () => {
  const astraPage = fixture("gpt-6.3-astra.md"), todayLineup = lineupOf(today());
  const stored: PreviousLineup = { entries: todayLineup.entries, flagshipId: "gpt-6.3-astra" };
  const cases: [string, Record<string, string>, string][] = [
    // Review 3, A1: a details line about APIs is not the status field.
    ["details availability line", { ...today(), [page("gpt-6.3-astra")]: replaced(astraPage, "- Output modalities: text\n", "- Output modalities: text\n- Availability: Responses and Chat Completions; Realtime in beta\n") }, "gpt-6.3-astra"],
    // Review 3, A2: an ID carrying a lifecycle word, listed first with an ordinary page, is held by the rule.
    ["preview in the ID", { ...withNova({ entry: "- [GPT-7 Nova](/api/docs/models/gpt-7-nova-preview.md): Our new flagship for long-running research and engineering work.\n" }), [page("gpt-7-nova-preview")]: fixture("gpt-7-nova.md").replace("Model ID: `gpt-7-nova`", "Model ID: `gpt-7-nova-preview`") }, "gpt-7-nova-preview"],
  ];
  for (const [kind, docs, heldId] of cases) {
    for (const previous of [stored, null]) {
      const { lineup } = lineupFor(docs, previous);
      assert.ok(heldEntriesOf(lineup).includes(heldId), kind);
      assert.doesNotThrow(() => assertUsableLineup(lineup, previous), kind);
      if (previous) assert.equal(lineup.flagshipId, "gpt-6.3-astra", kind);
      // First run: the misread model may be held, but nothing else is confirmed because of it.
      else assert.deepEqual(lineup.entries.map((m) => m.id), todayLineup.entries.map((m) => m.id).filter((id) => id !== heldId), kind);
      assert.ok(lineup.excluded.every((e) => e.held), kind);
    }
  }
});

test("every model-page link in the featured section becomes an entry or a held watch entry with its position", () => {
  const stored: PreviousLineup = { entries: lineupOf(today()).entries, flagshipId: "gpt-6.3-astra" };
  const lineup = fixture("models.md"), astra = "- [GPT-6.3 Astra](/api/docs/models/gpt-6.3-astra.md)";
  for (const [kind, text, position] of [
    ["bold note above the list", replaced(lineup, "## Featured models\n\n", "## Featured models\n\n**New:** [GPT-7 Nova](/api/docs/models/gpt-7-nova) is here.\n\n"), 0],
    ["another bullet style", replaced(lineup, astra, "* [GPT-7 Nova](/api/docs/models/gpt-7-nova.md): Our new flagship.\n" + astra), 0],
    ["absolute link in prose after the list", replaced(lineup, "## Browse our full catalog", "Try https://developers.openai.com/api/docs/models/gpt-7-nova.md today.\n\n## Browse our full catalog"), 4],
  ] as const) {
    const docs = { ...today(), [LINEUP]: text };
    const { result } = lineupFor(docs);
    assert.deepEqual(result.watch.map((w) => [w.id, w.position, w.evidence[0].kind]), [["gpt-7-nova", position, "docs-lineup"]], kind);
    for (const previous of [stored, null]) {
      const { lineup: built } = lineupFor(docs, previous);
      assert.deepEqual([built.flagshipId, built.entries.map((m) => m.id)], ["gpt-6.3-astra", TODAY], kind);
      assert.deepEqual(heldEntriesOf(built), ["gpt-7-nova"], kind);
      assert.doesNotThrow(() => assertUsableLineup(built, previous), kind);
    }
  }
  // Links to today's entries and to the catalog are not strays.
  assert.deepEqual(lineupFor({ ...today(), [LINEUP]: replaced(lineup, "## Featured models\n\n", "## Featured models\n\nStart with [GPT-6.3 Astra](/api/docs/models/gpt-6.3-astra) or browse [all models](/api/docs/models/all).\n\n") }).result.watch, []);
});

test("a deprecations row is the model's own only when its cell holds nothing but model IDs", () => {
  const stored: PreviousLineup = { entries: lineupOf(today()).entries, flagshipId: "gpt-6.3-astra" };
  const first = "| **Dec 1, 2026**";
  const withRow = (cell: string) => ({ ...today(), [DEPRECATIONS]: replaced(fixture("deprecations.md"), first, `| **Dec 11, 2026** | ${cell} | ` + "`gpt-4o-mini` | Aug 29, 2024 |\n" + first) });
  // Review 4, A1: the real feature-retirement row form, naming today's models.
  for (const id of ["gpt-6.3-astra", "gpt-6-luna"]) {
    const docs = withRow(`New fine-tuning training on ` + "`" + id + "`");
    for (const previous of [stored, null]) {
      const { lineup } = lineupFor(docs, previous);
      assert.deepEqual(heldEntriesOf(lineup), [id], `${id} ${!!previous}`);
      assert.match(lineup.excluded[0].reason, /retirement that is not only of models/);
      assert.ok(lineup.excluded.every((e) => e.held));
      assert.doesNotThrow(() => assertUsableLineup(lineup, previous));
      if (previous) assert.deepEqual([lineup.flagshipId, lineup.entries.map((m) => m.id)], ["gpt-6.3-astra", TODAY]);
      else assert.deepEqual(lineup.entries.map((m) => m.id), TODAY.filter((m) => m !== id));
    }
    const model = lineupOf(today()).entries.find((m) => m.id === id)!;
    const r = enrich(model, docs);
    verifiedExcept(r.fields, ["availability"]);
    assert.match(r.fields.availability?.error ?? "", /retirement that is not only of models/);
  }
  // Control: a row that names only model IDs states the retirement.
  const luna = lineupFor(withRow("`gpt-6-luna`, `gpt-6-luna-2026-09-22`"), stored).lineup;
  assert.deepEqual(luna.entries.map((m) => m.id), TODAY.slice(0, 3));
  assert.deepEqual(luna.excluded.map((e) => [e.id, e.held, e.reason]), [["gpt-6-luna", false, "Provider marks it deprecated"]]);
  // The flagship's own row still demotes it only through the rule's guard: held and shown.
  const astra = lineupFor(withRow("`gpt-6.3-astra`"), stored).lineup;
  assert.equal(astra.flagshipId, "gpt-6.3-astra");
  assert.deepEqual(heldEntriesOf(astra), ["gpt-6.3-astra"]);
});

test("links in the models page introduction are prose, not lineup entries; stray links inside Featured stay held", () => {
  const stored: PreviousLineup = { entries: lineupOf(today()).entries, flagshipId: "gpt-6.3-astra" };
  const intro = (docs: Record<string, string>, text: string) => ({ ...docs, [LINEUP]: replaced(docs[LINEUP], "## Featured models", text + "\n\n## Featured models") });
  // A model named only in the introduction is not listed: nothing held, nothing published.
  const named = intro(today(), "Meet [GPT-7 Nova](/api/docs/models/gpt-7-nova), our new flagship.");
  for (const previous of [stored, null]) {
    const { lineup, result } = lineupFor(named, previous);
    assert.deepEqual([result.watch, lineup.flagshipId, lineup.entries.map((m) => m.id), lineup.excluded], [[], "gpt-6.3-astra", TODAY, []]);
  }
  // Review 6 freeze cases: a "Compare models" link and a link to an older catalogued model in the
  // introduction hold nothing and do not stop a newly listed first model from leading.
  for (const text of ["[Compare models](/api/docs/models/compare) side by side.", "Upgrading from [GPT-5.5](/api/docs/models/gpt-5.5.md)? Start here."]) {
    const { lineup, result } = lineupFor(intro(withNova(), text), stored);
    assert.deepEqual([result.watch, heldEntriesOf(lineup), lineup.flagshipId], [[], [], "gpt-7-nova"], text);
    assert.doesNotThrow(() => assertUsableLineup(lineup, stored), text);
  }
  // Inside the featured section, a stray link is still an unknown: held at its position.
  const inside = { ...today(), [LINEUP]: replaced(fixture("models.md"), "## Featured models\n\n", "## Featured models\n\nMeet [GPT-7 Nova](/api/docs/models/gpt-7-nova).\n\n") };
  assert.deepEqual(lineupFor(inside).result.watch.map((w) => [w.id, w.position, w.url]), [["gpt-7-nova", 0, page("gpt-7-nova")]]);
  const below = { ...today(), [LINEUP]: replaced(fixture("models.md"), "See [how OpenAI uses your data]", "Meet [GPT-7 Nova](/api/docs/models/gpt-7-nova).\n\nSee [how OpenAI uses your data]") };
  assert.deepEqual(lineupFor(below).result.watch, []);
});

test("catalog headings that disagree leave the model undecided, never quietly out", () => {
  const stored: PreviousLineup = { entries: lineupOf(today()).entries, flagshipId: "gpt-6.3-astra" };
  const astraEntry = "- [GPT-6.3 Astra](/api/docs/models/gpt-6.3-astra.md): Our flagship model for your hardest projects\n";
  const catalog = fixture("all.md").replace("## Realtime & audio\n\n", (m) => m + astraEntry);
  assert.notEqual(catalog, fixture("all.md"));
  const docs = { ...today(), [CATALOG]: catalog };
  assert.match(discover(docs).models[0].undecided ?? "", /^Filed under catalog headings that disagree: "Flagship models, Realtime & audio"/);
  for (const previous of [stored, null]) {
    const { lineup } = lineupFor(docs, previous);
    assert.deepEqual(heldEntriesOf(lineup), ["gpt-6.3-astra"]);
    assert.ok(lineup.excluded.every((e) => e.held));
    assert.doesNotThrow(() => assertUsableLineup(lineup, previous));
    if (previous) assert.equal(lineup.flagshipId, "gpt-6.3-astra");
  }
  // An inherited property name is not a reviewed heading.
  const odd = lineupFor({ ...today(), [CATALOG]: replaced(fixture("all.md"), "## Flagship models", "## constructor") }).lineup;
  assert.deepEqual(heldEntriesOf(odd), TODAY);
  // A new model filed under a text heading and the deprecated heading is held too.
  const novaDocs = withNova();
  novaDocs[CATALOG] = replaced(novaDocs[CATALOG], "## Deprecated models\n\nIncludes models that have already shut down.\n\n", "## Deprecated models\n\nIncludes models that have already shut down.\n\n" + NOVA_ENTRY);
  const nova = lineupFor(novaDocs);
  assert.match(nova.result.models[0].undecided ?? "", /disagree/);
  assert.deepEqual([nova.lineup.flagshipId, heldEntriesOf(nova.lineup)], ["gpt-6.3-astra", ["gpt-7-nova"]]);
});

test("status sentences hold the model only when their subject is the model", () => {
  const novaPage = fixture("gpt-7-nova.md");
  for (const sentence of ["GPT-7 Nova is available in preview.", "Released as a research preview.", "Your organization must be verified to use this model.", "It is currently in preview.", "Access to this model is limited to approved partners.", "GPT-7 Nova is available to a small group of trusted partners.", "Access to GPT-7 Nova is by application.", "Access to GPT-7 Nova requires organization verification.", "Using GPT-7 Nova requires approval."]) {
    const { lineup } = lineupFor(withNova({ page: replaced(novaPage, "## Model details", sentence + "\n\n## Model details") }));
    assert.deepEqual([lineup.flagshipId, heldEntriesOf(lineup)], ["gpt-6.3-astra", ["gpt-7-nova"]], sentence);
    assert.ok(lineup.excluded[0].reason.includes(sentence.slice(0, 40)), sentence);
  }
  const astraPage = fixture("gpt-6.3-astra.md");
  for (const sentence of ["Persistent reasoning is now in beta.", "Audio output is limited to 30 minutes per request.", "Structured outputs are limited to 100 properties.", "The Assistants API is deprecated.",
    "GPT-6.3 Astra is limited to 922,000 input tokens per request.", "Ultrafast mode is in beta for GPT-6.3 Astra.", "GPT-6.3 Astra's persistent reasoning is now in beta.", "Ultrafast mode for GPT-6.3 Astra is available in preview.",
    // Launch copy is not a restriction.
    "GPT-6.3 Astra is available to developers through the Responses API and Chat Completions.", "It is rolling out to all developers on paid tiers."]) {
    const docs = { ...today(), [page("gpt-6.3-astra")]: replaced(astraPage, "## Model details", sentence + "\n\n## Model details") };
    const { lineup } = lineupFor(docs);
    assert.deepEqual([lineup.flagshipId, lineup.entries.map((m) => m.id), lineup.excluded], ["gpt-6.3-astra", TODAY, []], sentence);
    assert.deepEqual(enrich(lineup.entries[0], docs).errors, [], sentence);
  }
});

test("introduction links that lag the featured list change nothing", () => {
  const stored: PreviousLineup = { entries: lineupOf(today()).entries, flagshipId: "gpt-6.3-astra" };
  const luna = "- [GPT-6 Luna](/api/docs/models/gpt-6-luna.md): Our most efficient model for focused, high-volume tasks.\n";
  const run = (docs: Record<string, string>) => { const { lineup, result } = lineupFor(docs, stored); assert.doesNotThrow(() => assertUsableLineup(lineup, stored)); return { lineup, result }; };
  // Today the introduction links three featured models: nothing comes of it.
  assert.deepEqual(discover(today()).watch, []);
  // (a) The lowest model leaves the list while the introduction still links it: it is simply delisted.
  const a = run({ ...today(), [LINEUP]: replaced(fixture("models.md"), luna, "") });
  assert.deepEqual([a.result.watch, a.lineup.flagshipId, a.lineup.entries.map((m) => m.id), a.lineup.excluded], [[], "gpt-6.3-astra", TODAY.slice(0, 3), []]);
  // (b) A new model replaces it while the introduction lags: the new model is published, the flagship stays.
  const next = "- [GPT-6.4 Luna](/api/docs/models/gpt-6.4-luna.md): Our most efficient model for focused, high-volume tasks.\n";
  const b = run({ ...today(), [LINEUP]: replaced(fixture("models.md"), luna, next), [CATALOG]: replaced(fixture("all.md"), luna, next + luna),
    [page("gpt-6.4-luna")]: replaced(replaced(fixture("gpt-6-luna.md"), "# GPT-6 Luna\n", "# GPT-6.4 Luna\n"), "Model ID: `gpt-6-luna`", "Model ID: `gpt-6.4-luna`") }).lineup;
  assert.deepEqual([b.flagshipId, b.entries.map((m) => m.id), b.excluded], ["gpt-6.3-astra", [...TODAY.slice(0, 3), "gpt-6.4-luna"], []]);
  // (c) A new model is listed first while the introduction still links a model no longer listed: the new model leads.
  const docs = withNova();
  docs[LINEUP] = replaced(docs[LINEUP], luna, "");
  const c = run(docs).lineup;
  assert.deepEqual([c.flagshipId, c.excluded], ["gpt-7-nova", []]);
});

test("a price tied to a date outside the pricing table fails pricing alone", () => {
  const docs = today(), astra = lineupOf(docs).entries[0];
  const announced = replaced(fixture("gpt-6.3-astra.md"), "## Model details", "Starting January 1, 2027, input costs $16 and output costs $80 per million tokens.\n\n## Model details");
  const r = enrich(astra, { ...docs, [page("gpt-6.3-astra")]: announced });
  verifiedExcept(r.fields, ["pricing"]);
  assert.match(r.errors[0], /^pricing: Price change stated outside the pricing table: Starting January 1, 2027, input costs \$16/);
  const percent = replaced(fixture("gpt-6.3-astra.md"), "## Model details", "Prices increase by 25% on January 1, 2027.\n\n## Model details");
  const p = enrich(astra, { ...docs, [page("gpt-6.3-astra")]: percent });
  verifiedExcept(p.fields, ["pricing"]);
  assert.match(p.errors[0], /^pricing: Price change stated outside the pricing table: Prices increase by 25% on January 1, 2027\./);
  const noYear = enrich(astra, { ...docs, [page("gpt-6.3-astra")]: replaced(fixture("gpt-6.3-astra.md"), "## Model details", "Output prices increase by 25% on March 1.\n\n## Model details") });
  verifiedExcept(noYear.fields, ["pricing"]);
  assert.match(noYear.errors[0], /on March 1\./);
});

test("catalog headings state only negatives; an unreviewed or missing filing is held, never dropped", () => {
  const sol = "- [GPT-6.2 Sol](/api/docs/models/gpt-6.2-sol.md): Our go-to model for everyday work, from coding to powering agents at scale.\n";
  const terra = "- [GPT-6.1 Terra](/api/docs/models/gpt-6.1-terra.md): A fast, efficient model for visual reasoning, precise computer use, and clear, natural writing.\n";
  const luna = "- [GPT-6 Luna](/api/docs/models/gpt-6-luna.md): Our most efficient model for focused, high-volume tasks.\n";
  let catalog = replaced(fixture("all.md"), sol, "");                                                                  // filed nowhere
  catalog = replaced(catalog, terra, "").replace("Advanced cyber models for defenders\n\n", (m) => m + terra);         // a real heading not yet reviewed
  catalog = replaced(catalog, luna, "").replace("Includes models that have already shut down.\n\n", (m) => m + luna); // deprecated
  const { lineup } = lineupFor({ ...today(), [CATALOG]: catalog });
  assert.deepEqual(lineup.entries.map((m) => m.id), ["gpt-6.3-astra"]);
  assert.deepEqual(lineup.excluded.map((e) => [e.id, e.held, e.reason]), [
    ["gpt-6.2-sol", true, "Its lineup entry says something this site cannot classify: Not listed in the model catalog"],
    ["gpt-6.1-terra", true, 'Its lineup entry says something this site cannot classify: Filed under a catalog heading not yet reviewed: "OpenAI Daybreak"'],
    ["gpt-6-luna", false, "Provider marks it deprecated"]]);
  // A new first model under a heading nobody reviewed is held, and today's flagship stays.
  const held = lineupFor(withNova({ catalogEntry: "" }));
  assert.deepEqual([held.lineup.flagshipId, held.lineup.excluded.map((e) => [e.id, e.held])], ["gpt-6.3-astra", [["gpt-7-nova", true]]]);
  const imaged = replaced(fixture("all.md"), sol, "").replace("Models for image generation and editing.\n\n", (m) => m + sol);
  // The catalog states it is not a text model, so its page is not read; the lineup rule then reports its lifecycle as not stated.
  const special = lineupFor({ ...today(), [CATALOG]: imaged });
  assert.equal(special.result.models[1].modelClass, "other");
  assert.deepEqual([special.lineup.entries.map((m) => m.id), special.lineup.excluded.map((e) => e.id)], [["gpt-6.3-astra", "gpt-6.1-terra", "gpt-6-luna"], ["gpt-6.2-sol"]]);
  assert.throws(() => discover({ ...today(), [LINEUP]: fixture("models.md").replace("## Featured models", "## Recommended models") }), /Featured models" missing/);
  assert.throws(() => discover({ ...today(), [CATALOG]: "# All models\n" }), /catalog lists no models/);
  assert.throws(() => discover({ ...today(), [LINEUP]: fixture("models.md").replace(/^- \[GPT-6[^\n]*\n/gm, "") }), /no featured models/);
});

test("leaked IDs are never lineup models; visible strays in the featured section and unreadable entries are watched", () => {
  const leaks = ["gpt-9-prose", "gpt-9-comment", "gpt-9-code", "gpt-9-script", "gpt-9-nested", "gpt-9-legacy", "gpt-9-catalog"];
  const lineup = replaced(fixture("models.md"), "## Featured models\n\n", [
    "## Featured models\n",
    "Try [GPT-9 Prose](/api/docs/models/gpt-9-prose.md) when it ships: Our next flagship.",
    "<!--\n- [GPT-9 Comment](/api/docs/models/gpt-9-comment.md): Hidden flagship\n-->",
    "```markdown\n- [GPT-9 Code](/api/docs/models/gpt-9-code.md): Example only\n```",
    "<script>\n- [GPT-9 Script](/api/docs/models/gpt-9-script.md): Injected\n</script>",
    "",
  ].join("\n")).replace("- [GPT-6 Luna](/api/docs/models/gpt-6-luna.md): Our most efficient model for focused, high-volume tasks.\n",
    "- [GPT-6 Luna](/api/docs/models/gpt-6-luna.md): Our most efficient model for focused, high-volume tasks.\n  - [GPT-9 Nested](/api/docs/models/gpt-9-nested.md): Sub-item\n\n## Legacy models\n\n- [GPT-9 Legacy](/api/docs/models/gpt-9-legacy.md): Older flagship\n")
    + "\n- [GPT-9 Catalog](/api/docs/models/gpt-9-catalog.md): Catalog only\n";
  const catalog = fixture("all.md").replace("## Deprecated models\n\nIncludes models that have already shut down.\n\n", (m) => m + leaks.map((id) => `- [${id}](/api/docs/models/${id}.md): Deprecated. Old\n`).join(""));
  const result = discover({ ...today(), [LINEUP]: lineup, [CATALOG]: catalog });
  assert.deepEqual(result.models.map((m) => m.id), TODAY);
  // Links that are visible in the featured section are reported and held, never published; hidden
  // markup, code samples and other sections are not the lineup at all.
  assert.deepEqual(result.watch.map((w) => [w.id, w.position]), [["gpt-9-prose", 0], ["gpt-9-nested", 5]]);
  assert.deepEqual(result.models.map((m) => m.position), [1, 2, 3, 4]);
  const odd = discover({ ...today(), [LINEUP]: replaced(fixture("models.md"), "- [GPT-6 Luna](/api/docs/models/gpt-6-luna.md):", "- [GPT-6 Luna] (/api/docs/models/gpt-6-luna.md):").replace("## Browse our full catalog", "- Coming soon: a new model\n\n## Browse our full catalog") });
  assert.deepEqual(odd.models.map((m) => m.id), TODAY.slice(0, 3));
  assert.deepEqual(odd.watch.map((w) => [w.id, w.name]), [["gpt-6-luna", null], ["(no model link)", null]]);
  assert.equal(odd.watch[0].position, 3);
  assert.equal(odd.watch[0].reason.startsWith("Unrecognized featured entry: - [GPT-6 Luna]"), true);
});

test("a cached price that is gone, unreadable or contradictory is left out, and the rest of the price stands", () => {
  const astraRow = "| Cached input | $0.4 | 1M tokens |\n", terraRow = "| Cached input | $0.05 | 1M tokens |\n", share = "- Cached input tokens are priced at 5% of the uncached input token rate.\n";
  const cases: [string, string, string][] = [
    ["gpt-6.3-astra", astraRow, ""],
    ["gpt-6.3-astra", astraRow, "| Cached input | - | 1M tokens |\n"],
    ["gpt-6.3-astra", astraRow, "| Cached input | From $0.4 | 1M tokens |\n"],
    ["gpt-6.3-astra", astraRow, "| Cached input | $0.4 | 1K tokens |\n"],
    ["gpt-6.3-astra", astraRow, "| Cached input | $0 | 1M tokens |\n"],
    ["gpt-6.3-astra", astraRow, "| Cached input | $8.5 | 1M tokens |\n"],
    ["gpt-6.3-astra", astraRow, `${astraRow}| Cached input | $0.8 | 1M tokens |\n`],
    // The sentence and the row must say the same. The sentence alone is a share, not a price: it is not worked out.
    ["gpt-6.1-terra", share, share.replace("5%", "10%")],
    ["gpt-6.1-terra", terraRow, "| Cached input | $0.1 | 1M tokens |\n"],
    ["gpt-6.1-terra", terraRow, ""],
  ];
  for (const [id, from, to] of cases) {
    const model = lineupOf(today()).entries.find((m) => m.id === id)!, docs = { ...today(), [model.url]: replaced(fixture(`${id}.md`), from, to) };
    const rest = structuredClone(EXPECTED[id].pricing) as FieldValues["pricing"];
    delete rest.cachedInput;
    const fresh = enrich(model, docs);
    assert.deepEqual([fresh.errors, fresh.fields.pricing?.value], [[], rest], to);
    // The last reading had one. The page no longer states it, so it goes: it is not kept beside today's price.
    const next = enrich(model, docs, enrich(model, today()).fields, t2).fields.pricing;
    assert.deepEqual([fieldDisplay(next), next?.verifiedAt, next?.value], ["verified", t2, rest], to);
  }
  // A long-context cached price above the price of new text was not read right: it alone is left out.
  const astra = lineupOf(today()).entries[0];
  const dear = enrich(astra, { ...today(), [astra.url]: replaced(fixture("gpt-6.3-astra.md"), "cached input costs $0.80,", "cached input costs $18,") });
  assert.deepEqual([dear.errors, dear.fields.pricing?.value?.cachedInput, dear.fields.pricing?.value?.longContext], [[], 0.4, { above: 272_000, input: 16, output: 60 }]);
});

test("mangled pricing: the flagship stays, pricing alone is pending, an earlier price is kept with its date", () => {
  const astraPage = fixture("gpt-6.3-astra.md");
  const pricing = astraPage.slice(astraPage.indexOf("## Pricing"), astraPage.indexOf("## Endpoints"));
  const damaged = {
    note: replaced(astraPage, "- Batch costs half the Standard rate.", "- Prices rise by a quarter for requests sent on weekends.\n- Batch costs half the Standard rate."),
    removed: astraPage.replace(pricing, ""),
  };
  assert.notEqual(damaged.removed, astraPage);
  const previous = enrich(lineupOf(today()).entries[0], today()).fields;
  for (const [kind, body] of Object.entries(damaged)) {
    const docs = { ...today(), [page("gpt-6.3-astra")]: body }, lineup = lineupOf(docs);
    assert.deepEqual([lineup.flagshipId, lineup.entries.length], ["gpt-6.3-astra", 4], kind);
    const fresh = enrich(lineup.entries[0], docs);
    verifiedExcept(fresh.fields, ["pricing"]);
    assert.deepEqual(fresh.errors, [kind === "note" ? "pricing: Unrecognized pricing note: - Prices rise by a quarter for requests sent on weekends." : "pricing: Pricing section missing"]);
    const kept = enrich(lineup.entries[0], docs, previous, t2);
    assert.equal(fieldDisplay(kept.fields.pricing), "kept", kind);
    assert.deepEqual([kept.fields.pricing?.value, kept.fields.pricing?.verifiedAt, kept.fields.pricing?.failedAt], [EXPECTED["gpt-6.3-astra"].pricing, t1, t2]);
    assert.equal(kept.fields.pricing?.error, fresh.errors[0].slice("pricing: ".length));
    assert.equal(kept.fields.context?.verifiedAt, t2);
  }
});

test("availability and confirmation follow the deprecations page; release dates follow the changelog", () => {
  const astra = lineupOf(today()).entries[0];
  const listed = replaced(fixture("deprecations.md"), "| **Jun 1, 2027**  | `gpt-live-1`", "| **Jun 2, 2027** | `gpt-6.3-astra` | Deprecated | `gpt-7-nova` | Dec 2, 2026 |\n| **Jun 1, 2027**  | `gpt-live-1`");
  assert.deepEqual(enrich(astra, { ...today(), [DEPRECATIONS]: listed }).fields.availability?.value, { status: "deprecated", releasedOn: "2026-12-11", retiresOn: "2027-06-02" });
  const out = lineupFor({ ...today(), [DEPRECATIONS]: listed }).lineup;
  assert.deepEqual([out.flagshipId, out.excluded.map((e) => [e.id, e.held, e.reason])], ["gpt-6.2-sol", [["gpt-6.3-astra", false, "Provider marks it deprecated"]]]);
  const past = fixture("deprecations.md").replace(/^\| \*\*Dec 1, 2026\*\* +\| `gpt-image-1-mini`/m, "| **Dec 1, 2026** | `gpt-6.3-astra`");
  assert.notEqual(past, fixture("deprecations.md"));
  assert.deepEqual(enrich(astra, { ...today(), [DEPRECATIONS]: past }).fields.availability?.value, { status: "deprecated", releasedOn: "2026-12-11", retiresOn: "2026-12-01" });
  const redefined = replaced(fixture("deprecations.md"), "OpenAI hasn't announced its retirement.", "OpenAI may retire it at any time.");
  const r = enrich(astra, { ...today(), [DEPRECATIONS]: redefined });
  verifiedExcept(r.fields, ["availability"]);
  assert.match(r.errors[0], /no longer defines the Active state/);
  assert.deepEqual(lineupFor({ ...today(), [DEPRECATIONS]: redefined }).lineup.excluded.map((e) => e.held), [true, true, true, true]);
  // The sentence that says where a retiring model is listed was reworded on 2026-12-12. Only the
  // wording on the page today is accepted; the earlier one, and any other, holds the lineup.
  const morning = fixture("deprecations-2026-12-12-morning.md"), now = fixture("deprecations.md");
  assert.ok(morning.includes("look for your model ID in the **Affected model** column") && now.includes("look for the exact model ID from your request in the **Affected model** column."));
  const quiet = lineupFor(today()).lineup;
  assert.deepEqual([quiet.entries.map((m) => m.id), quiet.flagshipId, quiet.excluded], [TODAY, "gpt-6.3-astra", []]);
  const allHeld = (deprecations: string, reason: RegExp) => {
    assert.match(enrich(astra, { ...today(), [DEPRECATIONS]: deprecations }).errors[0], reason);
    assert.deepEqual(lineupFor({ ...today(), [DEPRECATIONS]: deprecations }).lineup.excluded.map((e) => [e.held, e.shown]), TODAY.map(() => [true, undefined]));
  };
  for (const reworded of [
    morning,
    replaced(now, "look for the exact model ID from your request in the **Affected model** column.", "look for a similar model ID in the **Affected model** column."),
    replaced(now, "in the **Affected model** column. For a fine-tuned", "in the **Affected model** column or on the model's own page. For a fine-tuned"),
    replaced(now, "In [Upcoming deprecations](#upcoming-deprecations) and [Past deprecations](#past-deprecations), look for", "In [Upcoming deprecations](#upcoming-deprecations) and [Feature and endpoint deprecations](#feature-and-endpoint-deprecations), look for"),
    replaced(now, "In [Upcoming deprecations](#upcoming-deprecations) and [Past deprecations](#past-deprecations), look for", "In the [retirement schedule](/api/docs/retirements), look for"),
  ]) allHeld(reworded, /no longer defines the Active state/);
  // Absence from the tables means nothing when a table the sentence names is gone or renamed.
  const upcomingHeader = now.split("\n").find((l) => /^\| Shutdown date +\| Affected model +\| Status/.test(l))!, pastHeader = now.split("\n").find((l) => /^\| Shutdown date +\| Affected model or feature/.test(l))!;
  for (const broken of [
    replaced(now, upcomingHeader, upcomingHeader.replace("Affected model", "Model         ")),
    replaced(now, pastHeader, pastHeader.replace("Affected model or feature", "Retired item             ")),
    replaced(now, "## Past deprecations", "## Earlier changes"),
  ]) allHeld(broken, /no longer has both tables of affected models/);
  const changelog = fixture("changelog.md"), [, sol, terra] = lineupOf(today()).entries;
  const later = replaced(changelog, "## December, 2026\n\n", "## December, 2026\n\n### Dec 12\n\nFeature · Model: gpt-6.2-sol\n\nRead [GPT-6.2 Sol](https://developers.openai.com/api/docs/models/gpt-6.2-sol) news.\n\n");
  assert.equal(enrich(sol, { ...today(), [CHANGELOG]: later }).fields.availability?.value?.releasedOn, "2026-11-17");
  const unlinked = replaced(changelog, "Released [GPT-6.1 Terra](https://developers.openai.com/api/docs/models/gpt-6.1-terra)", "Released GPT-6.1 Terra");
  assert.match(enrich(terra, { ...today(), [CHANGELOG]: unlinked }).fields.availability?.error ?? "", /No release entry/);
});

// On 2026-12-21 the page became "Updates": a "What's new" section, then the changelog as a section
// of its own with every date heading one level deeper. Captured 2026-12-23, complete.
test("release dates are read from the Changelog section of the Updates page, and never from What's new", () => {
  const updates = fixture("2026-12-23/changelog.md"), entries = lineupOf(today()).entries, [astra] = entries;
  const read = (changelog: string, model = astra) => enrich(model, { ...today(), [CHANGELOG]: changelog }).fields.availability;
  const SECTION = "## Changelog\n", MONTH = "### December, 2026\n", RELEASE = "#### Dec 11\n\nFeature · Model: gpt-6.3-astra · API: v1/responses · API: v1/chat/completions\n";
  // The same dates as in the earlier layout, for every model of the lineup.
  for (const model of entries) {
    const before = read(fixture("changelog.md"), model), after = read(updates, model);
    assert.ok(before?.value?.releasedOn, model.id);
    assert.deepEqual([after?.value, after?.error], [before.value, before.error], model.id);
  }
  // A complete release entry above the section is not a release.
  const nova = { ...astra, id: "gpt-7-nova", name: "GPT-7 Nova" }, novaEntry = "Feature · Model: gpt-7-nova\n\nReleased [GPT-7 Nova](https://developers.openai.com/api/docs/models/gpt-7-nova).\n\n";
  const above = replaced(updates, SECTION, `### December, 2026\n\n#### Dec 22\n\n${novaEntry}${SECTION}`), inside = replaced(updates, MONTH, `${MONTH}\n#### Dec 22\n\n${novaEntry}`);
  assert.deepEqual([...releaseDates(above, [nova.id])], []);
  assert.deepEqual([...releaseDates(inside, [nova.id])], [[nova.id, "2026-12-22"]]);
  // Nor is one in a section after the changelog.
  assert.deepEqual([...releaseDates(`${updates}\n## Archive\n\n### December, 2026\n\n#### Dec 22\n\n${novaEntry}`, [nova.id])], []);
  // A date heading that cannot be read, a renamed section and a repeated one give no date and say why.
  for (const [changelog, reason] of [
    [replaced(updates, RELEASE, RELEASE.replace("Dec 11", "11 December")), /date heading of the release entry is unreadable/],
    [replaced(updates, MONTH, "### Winter 2026\n"), /date heading of the release entry is unreadable/],
    [replaced(updates, SECTION, "## Earlier updates\n"), /No release entry/],
    [`${updates}\n## Changelog\n`, /section "Changelog" is repeated/],
  ] as const) {
    const r = read(changelog);
    assert.equal(r?.value ?? null, null);
    assert.match(r?.error ?? "", reason);
  }
});

test("PDF input only from the guide's positive statement, for a model that takes images on an endpoint that accepts PDF", () => {
  const docs = today(), astra = lineupOf(docs).entries[0];
  const changed = replaced(fixture("file-inputs.md"), "sends both to models that accept image inputs.", "sends both to selected models.");
  const r = enrich(astra, { ...docs, [FILE_INPUTS]: changed });
  verifiedExcept(r.fields, ["inputs"]);
  assert.match(r.errors[0], /which models receive PDF input/);
  const noEndpoint = replaced(replaced(fixture("gpt-6.3-astra.md"), "| Chat Completions | `v1/chat/completions` | Supported |", "| Chat Completions | `v1/chat/completions` | Not supported |"), "| Responses | `v1/responses` | Supported |", "| Responses | `v1/responses` | Not supported |");
  const n = enrich(astra, { ...docs, [page("gpt-6.3-astra")]: noEndpoint });
  assert.deepEqual([n.fields.inputs?.value, n.fields.inputs?.alsoFrom], [["text", "image", "audio"], undefined]);
  const textOnly = enrich(astra, { ...docs, [page("gpt-6.3-astra")]: replaced(fixture("gpt-6.3-astra.md"), "- Input modalities: text, image, audio", "- Input modalities: text, audio") });
  assert.deepEqual(textOnly.fields.inputs?.value, ["text", "audio"]);
});

test("unreviewed wording fails only its own field and names the line", () => {
  const cases: [string, string, string, string, FieldName[], RegExp][] = [
    ["gpt-6.3-astra", "covers 30 minutes of retention", "lasts 30 minutes", "", ["pricing"], /^Unrecognized pricing note: - The cache write price lasts 30 minutes/],
    ["gpt-6.3-astra", "Batch costs half the Standard rate.", "Batch costs a third of the Standard rate.", "", ["pricing"], /^Unrecognized pricing note: - Batch costs a third of the Standard rate/],
    ["gpt-6.3-astra", "Above 272,000 input tokens, long-context rates apply", "Above 272,000 input tokens, premium rates apply", "", ["pricing"], /^Unrecognized pricing note: - Above 272,000 input tokens, premium rates apply/],
    ["gpt-6.2-sol", "input and cache rates double and output costs 1.5 times", "input and cache rates triple and output costs 1.5 times", "", ["pricing"], /^Unrecognized pricing note: - For requests with more than 272K input tokens, input and cache rates triple/],
    ["gpt-6.2-sol", "- Batch costs 50% of Standard rates.", "- Batch costs 50% of Standard rates for approved partners.", "", ["pricing"], /^Unrecognized pricing note: - Batch costs 50% of Standard rates for approved partners/],
    ["gpt-6.2-sol", "## Endpoints", "- Requests from new accounts are billed at 2x.\n\n## Endpoints", "", ["pricing"], /^Unrecognized pricing note: - Requests from new accounts are billed at 2x\./],
    ["gpt-6.1-terra", "| Input | $1 | 1M tokens |", "| Input | $1 | 1K tokens |", "", ["pricing"], /^Unrecognized pricing row: \| Input \| \$1 \| 1K tokens \|/],
    ["gpt-6.3-astra", "- Input modalities: text, image, audio", "- Input modalities: text, image, audio, hologram", "", ["inputs"], /^Unrecognized input modality list: text, image, audio, hologram/],
    ["gpt-6.3-astra", "- 1,050,000 context window", "- 1,05O,000 context window", "", ["context"], /^Unrecognized token count: 1,05O,000/],
    ["gpt-6.3-astra", "| Batch | `v1/batch` | Supported |", "| Batch | `v1/batch` | Waitlist |", "", ["inputs", "access"], /^Unrecognized endpoint row: \| Batch/],
    ["gpt-6.3-astra", "## Model details", "Access: Partner-only\n\n## Model details", "", ["access", "availability"], /states its status or access as: "Access: Partner-only"/],
    ["gpt-6.3-astra", "**Latest** ·", "**Spotlight** ·", "", ["availability"], /^Unreviewed model page banner: Spotlight/],
  ];
  for (const [target, from, to, model, pending, message] of cases) {
    const docs = today(), url = target.startsWith("https://") ? target : page(target);
    docs[url] = replaced(docs[url], from, to);
    const entry = lineupOf(today()).entries.find((m) => m.id === (model || target))!;
    const { fields, errors } = enrich(entry, docs);
    verifiedExcept(fields, pending);
    assert.equal(errors.length, pending.length, from);
    assert.ok(pending.some((name) => message.test(fields[name]?.error ?? "")), from);
  }
});

test("parsing is linear in the reviewer's shapes: many links, entries, filings, rows and columns", () => {
  const SIZE = 2 * 1024 * 1024, fill = (unit: string) => unit.repeat(Math.ceil(SIZE / unit.length)).slice(0, SIZE);
  const many = (make: (i: number) => string) => { const parts: string[] = []; let size = 0; for (let i = 0; size < SIZE; i++) { const s = make(i); parts.push(s); size += s.length; } return parts.join(""); };
  const featured = (text: string) => ({ [LINEUP]: replaced(fixture("models.md"), "## Featured models\n\n", "## Featured models\n\n" + text) });
  const astraLine = "- [GPT-6.3 Astra](/api/docs/models/gpt-6.3-astra.md): d\n";
  const shapes: Record<string, Record<string, string>> = {
    "distinct links on one line": featured(many((i) => `[m](/api/docs/models/m${i}) `) + "\n"),
    "a stray link per line": featured(many((i) => `See [m](/api/docs/models/m${i}).\n`)),
    "links in the introduction": { [LINEUP]: replaced(fixture("models.md"), "## Featured models", many((i) => `[m](/api/docs/models/m${i})\n`) + "\n## Featured models") },
    "many featured entries": featured(many((i) => `- [M${i}](/api/docs/models/m${i}.md): d\n`)),
    "one entry repeated and filed many times": { ...featured(fill(astraLine)), [CATALOG]: replaced(fixture("all.md"), "## Image", fill(astraLine) + "\n## Image") },
    "a wide deprecations table with many rows": { [DEPRECATIONS]: fixture("deprecations.md") + "\n## Upcoming deprecations\n\n| Shutdown date | Affected model | Status " + fill("| c ").slice(0, SIZE / 2) + "|\n" + fill("| **Dec 1, 2026** | `gpt-6.3-astra` and x |\n").slice(0, SIZE / 2) },
    "a deprecations cell of many IDs": { [DEPRECATIONS]: fixture("deprecations.md") + "\n| Shutdown date | Affected model or feature |\n| --- | --- |\n| **Dec 1, 2026** | `gpt-6.3-astra`" + fill(", `x`") + " |\n" },
    "many sentences on the page": { [page("gpt-6.3-astra")]: replaced(fixture("gpt-6.3-astra.md"), "## Model details", fill("It is a model that is now. ") + "\n\n## Model details") },
  };
  const model = lineupOf(today()).entries[0];
  for (const [kind, over] of Object.entries(shapes)) {
    const docs = { ...today(), ...over }, get = (url: string) => docs[url] ?? null;
    const started = Date.now();
    try { const result = adapter.discover(get, seen); buildLineup(result, adapter.allowed, confirmModels(adapter, result, get)); } catch { /* only time matters */ }
    const ctx: DetailContext = { model, doc: (url) => docs[url] };
    try { adapter.confirm(ctx); } catch { /* only time matters */ }
    for (const name of FIELD_NAMES) try { adapter.fields[name](ctx); } catch { /* only time matters */ }
    const took = Date.now() - started;
    assert.ok(took < 3000, `${kind}: ${took} ms`);
  }
});

test("parsing is linear: 2 MiB of hostile text through discovery, confirmation and every field", () => {
  const SIZE = 2 * 1024 * 1024, fill = (unit: string) => unit.repeat(Math.ceil(SIZE / unit.length)).slice(0, SIZE);
  const payloads: Record<string, string> = {
    "one line of #": fill("#"), "unclosed comment": "<!--" + fill("a"), "unclosed fence": "```\n" + fill("a\n"),
    "one table row of |": fill("|"), "repeated [a](": fill("[a]("), "spaces": fill(" "),
  };
  const model: DiscoveredModel = { id: "gpt-6.3-astra", name: "GPT-6.3 Astra", tagline: null, url: page("gpt-6.3-astra"), position: 0, lifecycle: "unknown", modelClass: "unknown", releasedOn: null, evidence: [] };
  const attempt = (run: () => unknown) => { try { run(); } catch { /* a refusal is fine; only time matters */ } };
  for (const [kind, payload] of Object.entries(payloads)) {
    // Raw, and embedded where each parser looks first.
    const embedded: Record<string, string> = {
      [LINEUP]: replaced(fixture("models.md"), "## Featured models\n\n", "## Featured models\n\n- " + payload + "\n"),
      [CATALOG]: fixture("all.md") + "\n- " + payload,
      [page("gpt-6.3-astra")]: replaced(replaced(fixture("gpt-6.3-astra.md"), "## Model details\n\n", "## Model details\n\n- " + payload + "\n"), "### Text tokens\n\n", "### Text tokens\n\n- " + payload + "\n"),
      [DEPRECATIONS]: fixture("deprecations.md") + "\n| " + payload, [CHANGELOG]: "## December, 2026\n\n### Dec 1\n\n" + payload, [FILE_INPUTS]: payload,
    };
    for (const docs of [new Proxy({}, { get: () => payload }) as Record<string, string>, embedded]) {
      const started = Date.now();
      attempt(() => adapter.discover((url) => docs[url], seen));
      const ctx: DetailContext = { model, doc: (url) => docs[url] };
      attempt(() => adapter.confirm(ctx));
      attempt(() => adapter.identity(ctx));
      for (const name of FIELD_NAMES) attempt(() => adapter.fields[name](ctx));
      const took = Date.now() - started;
      assert.ok(took < 2000, `${kind}: ${took} ms`);
    }
  }
});

test("the adapter source names no model, family or ID it reads today", () => {
  const source = readFileSync("src/lib/lineup/providers/openai.ts", "utf8");
  const models = discover(today()).models;
  assert.equal(models.length, 4);
  const words = new Set(models.flatMap((m) => [m.id, m.name, ...m.name.split(/\s+/), ...m.id.split("-")].filter((w) => w.length > 2)));
  for (const word of words) assert.equal(new RegExp(`(?<![A-Za-z0-9.-])${literal(word)}(?![A-Za-z0-9-])`, "i").test(source), false, word);
});

// ---- Pricing notes in a subsection of their own ---------------------------------
// Since 2026-12-17 the model pages put a caption above the price table and the notes
// under "### Pricing notes". Fixtures in 2026-12-17/: the four pages, complete.

const moved = (id: string) => fixture(`2026-12-17/${id}.md`);
const movedDocs = (): Record<string, string> => ({ ...today(), ...Object.fromEntries(TODAY.map((id) => [page(id), moved(id)])) });

test("pricing notes under their own heading: every model reads as before", () => {
  const docs = movedDocs(), lineup = lineupOf(docs);
  assert.deepEqual([lineup.entries.map((m) => m.id), lineup.flagshipId], [TODAY, "gpt-6.3-astra"]);
  for (const model of lineup.entries) {
    assert.ok(moved(model.id).includes("\n### Pricing notes\n") && !fixture(`${model.id}.md`).includes("### Pricing notes"), model.id);
    const result = enrich(model, docs);
    assert.deepEqual(result.errors, [], model.id);
    verifiedExcept(result.fields, []);
    for (const name of FIELD_NAMES) assert.deepEqual(result.fields[name]?.value, EXPECTED[model.id][name], `${model.id} ${name}`);
  }
});

test("pricing notes under their own heading: only the reviewed caption, subsections and notes are accepted", () => {
  const docs = movedDocs(), astra = lineupOf(docs).entries[0], body = moved("gpt-6.3-astra");
  const caption = "Standard rates for `gpt-6.3-astra` (short context).", notes = "### Pricing notes\n", batch = "- Batch costs half the Standard rate.";
  const long = body.split("\n").find((line) => line.startsWith("- Above 272,000 input tokens"))!;
  const cases: [string, RegExp][] = [
    // The caption is accepted for the page's own model and its stated context only, and once.
    [replaced(body, caption, "Standard rates for `gpt-6.2-sol` (short context)."), /Unrecognized pricing note: Standard rates for `gpt-6\.2-sol` \(short context\)\./],
    [replaced(body, caption, "Standard rates for `gpt-6.3-astra` (long context)."), /Unrecognized pricing note: Standard rates for `gpt-6\.3-astra` \(long context\)\./],
    [replaced(body, caption, "Introductory rates for `gpt-6.3-astra` (short context)."), /Unrecognized pricing note: Introductory rates/],
    [replaced(body, caption, caption + "\n\n" + caption), /Unrecognized pricing note: Standard rates for/],
    [replaced(body, notes, notes + "\n" + caption + "\n"), /Unrecognized pricing note: Standard rates for/],
    // A note is reviewed wherever it stands; a price row counts only in the table's subsection.
    [replaced(body, batch, "- Prices rise by a quarter for requests sent on weekends.\n" + batch), /Unrecognized pricing note: - Prices rise by a quarter for requests sent on weekends\./],
    [replaced(body, batch, "| Input | $1 | 1M tokens |\n" + batch), /Unrecognized pricing note: \| Input \| \$1 \| 1M tokens \|/],
    [replaced(body, notes, notes + "\n" + long + "\n"), /Conflicting long-context prices/],
    [replaced(body, notes, "### Text tokens\n\n" + long + "\n\n" + notes), /Text-token pricing is repeated/],
    [replaced(body, "## Endpoints", notes + "\n" + batch + "\n\n## Endpoints"), /Pricing notes are repeated/],
    [replaced(body, notes, "### Audio tokens\n"), /Unrecognized pricing subsection: Audio tokens/],
    [replaced(body, notes, "### Pricing notes (preview)\n"), /Unrecognized pricing subsection: Pricing notes \(preview\)/],
    [replaced(body, "### Text tokens\n", notes), /Pricing notes are repeated|Text-token pricing missing/],
    // "Short context" in the caption says a long-context rate exists: without it the price is half read.
    [replaced(body, long + "\n", ""), /Short-context rates are stated without a long-context rate/],
  ];
  for (const [page_, error] of cases) {
    const changed = { ...docs, [page("gpt-6.3-astra")]: page_ }, result = enrich(astra, changed);
    verifiedExcept(result.fields, ["pricing"]);
    assert.match(result.fields.pricing?.error ?? "", error);
    assert.equal(lineupOf(changed).flagshipId, "gpt-6.3-astra");
  }
  // The notes alone, without the price table, give no price.
  const tableGone = body.slice(0, body.indexOf("### Text tokens")) + body.slice(body.indexOf(notes));
  assert.match(enrich(astra, { ...docs, [page("gpt-6.3-astra")]: tableGone }).fields.pricing?.error ?? "", /Text-token pricing missing/);
});
