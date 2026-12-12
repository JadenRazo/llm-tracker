import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { assertUsableLineup, buildLineup, confirmModels, heldEntries, type PreviousLineup } from "@/lib/lineup/rules";
import { enrichFields, fieldDisplay } from "@/lib/lineup/merge";
import { geminiAdapter as adapter } from "@/lib/lineup/providers/gemini";
import { FIELD_NAMES, type DiscoveredModel, type DiscoveryResult, type FieldName, type ProfileFields } from "@/lib/lineup/types";

// Fixtures: official Gemini API docs captured 2026-12-12 (complete Markdown
// bodies), plus invented "-invented" variants and an invented model page.
const fixture = (name: string) => readFileSync(`scripts/fixtures/lineup/gemini/${name}`, "utf8");
const DOCS = "https://aistudio.google.com/docs/";
const LINEUP = DOCS + "models.md", PRICING = DOCS + "pricing.md", DEPRECATIONS = DOCS + "deprecations.md";
const page = (id: string) => `${DOCS}models/${id}.md`;
const seenAt = "2026-12-12T00:00:00.000Z", t1 = "2026-12-12T01:00:00.000Z", t2 = "2026-12-12T03:00:00.000Z";

const today = (): Record<string, string> => ({
  [LINEUP]: fixture("models.md"), [PRICING]: fixture("pricing.md"), [DEPRECATIONS]: fixture("deprecations.md"),
  [page("gemini-4-carbon")]: fixture("gemini-4-carbon.md"), [page("gemini-4-neon")]: fixture("gemini-4-neon.md"), [page("gemini-4-hydrogen")]: fixture("gemini-4-hydrogen.md"),
});
const discover = (docs: Record<string, string>) => adapter.discover((url) => docs[url] ?? null, seenAt);
const fetched = (docs: Record<string, string>) => (url: string) => { const body = docs[url]; if (body === undefined) throw new Error(`Not fetched: ${url}`); return body; };
/** Discovery, then confirmation from each listed model's own page, then the lineup rule. */
const build = (result: DiscoveryResult, docs: Record<string, string>) => buildLineup(result, adapter.allowed, confirmModels(adapter, result, fetched(docs)));
const lineupOf = (docs: Record<string, string>) => build(discover(docs), docs);
/** One full run against stored state: confirmation (published models too), the lineup rule and the usability gate. */
const runWith = (docs: Record<string, string>, previous: PreviousLineup | null = null) => {
  const result = discover(docs), lineup = buildLineup(result, adapter.allowed, confirmModels(adapter, result, fetched(docs), previous), previous);
  let error: string | null = null;
  try { assertUsableLineup(lineup, previous); } catch (e) { error = e instanceof Error ? e.message : String(e); }
  return { lineup, error };
};
const context = (model: DiscoveredModel, docs: Record<string, string>) => ({ model, doc: fetched(docs) });
const enrich = (model: DiscoveredModel, docs: Record<string, string>, previous: ProfileFields = {}, now = t1) => enrichFields(adapter, context(model, docs), previous, now);
/** Replaces the first `from` after the unique `scope` anchor. */
const changeAfter = (body: string, scope: string, from: string, to: string) => { const at = body.split(scope).length === 2 ? body.indexOf(scope) : -1; assert.ok(at >= 0, `fixture scope must occur once: ${scope.slice(0, 60)}`); const i = body.indexOf(from, at); assert.ok(i >= 0, from.slice(0, 60)); return body.slice(0, i) + to + body.slice(i + from.length); };
const change = (body: string, from: string, to: string) => { assert.equal(body.split(from).length, 2, `fixture anchor must occur once: ${from.slice(0, 60)}`); return body.replace(from, to); };
const flagship = (docs = today()) => { const lineup = lineupOf(docs); return lineup.entries.find((m) => m.id === lineup.flagshipId)!; };
/** Only the named fields fail; every other field is verified. */
function onlyFails(result: ReturnType<typeof enrich>, failing: Partial<Record<FieldName, RegExp>>) {
  assert.equal(result.identityError, null);
  for (const name of FIELD_NAMES) {
    const pattern = failing[name];
    if (pattern) { assert.equal(fieldDisplay(result.fields[name]), "pending", name); assert.match(result.fields[name]?.error ?? "", pattern, name); }
    else assert.equal(fieldDisplay(result.fields[name]), "verified", `${name}: ${result.fields[name]?.error}`);
  }
}

const CARBON_VALUES = {
  inputs: ["text", "image", "video", "audio", "pdf", "document"], outputs: ["text"],
  context: { tokens: 1_048_576, kind: "shared" }, output: { tokens: 65_536, extended: 1_048_576 },
  reasoning: { levels: ["low", "medium", "high"], mode: null, default: null },
  pricing: { input: 4, output: 20, changes: [], note: "Standard paid API rates; output includes thinking tokens. Caching, batch, service tiers and grounding have separate rates. Every processed token is billed, including internal tool system instructions and function declarations when grounding. Google Search grounding is billed per individual search query." },
  access: "Paid API tier only; not on the free tier",
  availability: { status: "active", releasedOn: "2026-11-10", retiresOn: null },
};

test("today's lineup: provider order, flagship and the excluded entries", () => {
  const result = discover(today());
  assert.deepEqual(result.watch, []);
  const lineup = build(result, today());
  assertUsableLineup(lineup);
  assert.deepEqual([heldEntries(lineup), lineup.watch], [[], []], "today: nothing held, no lineup watch entries");
  assert.deepEqual(lineup.entries.map((m) => [m.position, m.id, m.name]), [[0, "gemini-4-carbon", "Gemini 4 Carbon"], [1, "gemini-4-neon", "Gemini 4 Neon"], [2, "gemini-4-hydrogen", "Gemini 4 Hydrogen"]]);
  assert.equal(lineup.flagshipId, "gemini-4-carbon");
  const carbon = lineup.entries[0];
  assert.equal(carbon.url, page("gemini-4-carbon"));
  assert.match(carbon.tagline ?? "", /^Our strongest reasoning model, built for complex software engineering/);
  assert.deepEqual(carbon.evidence.map((e) => [e.kind, e.url]), [["docs-lineup", LINEUP]]);
  // Live-API-only cards (card "API" line and table annotation) and the deprecated table-only row.
  assert.deepEqual(lineup.excluded, [
    { id: "gemini-4-live", name: "Gemini 4 Live", reason: "Not a general text model", held: false, position: 3 },
    { id: "gemini-4-live-translate", name: "Gemini 4 Live Translate", reason: "Not a general text model", held: false, position: 4 },
    { id: "gemini-4-argon", name: "Gemini 4 Argon", reason: "Provider marks it deprecated", held: false, position: 5 },
  ]);
  // The lineup document states no general availability; each model's own page does.
  for (const m of result.models.slice(0, 3)) assert.deepEqual([m.lifecycle, m.modelClass], ["unknown", "unknown"]);
  for (const m of lineup.entries) assert.deepEqual(adapter.confirm(context(m, today())), { lifecycle: "ga", modelClass: "chat" });
  assert.deepEqual(adapter.confirmationDocuments(carbon), [page("gemini-4-carbon")]);
  for (const id of ["gemini-4-live", "gemini-4-live-translate"]) assert.equal(result.models.find((m) => m.id === id)?.modelClass, "other");
  assert.deepEqual(adapter.detailDocuments(carbon), [page("gemini-4-carbon"), PRICING, DEPRECATIONS]);
});

test("today's documents: every field of every lineup model is verified", () => {
  const docs = today(), lineup = lineupOf(docs);
  const expected: Record<string, Record<string, unknown>> = {
    "gemini-4-carbon": CARBON_VALUES,
    "gemini-4-neon": { ...CARBON_VALUES, reasoning: { levels: ["low", "medium", "high", "xhigh"], mode: null, default: null }, pricing: { ...CARBON_VALUES.pricing, input: 3, output: 15 }, availability: { status: "active", releasedOn: "2026-11-18", retiresOn: null } },
    "gemini-4-hydrogen": { ...CARBON_VALUES, reasoning: { levels: ["low", "medium", "high", "xhigh"], mode: null, default: null }, pricing: { ...CARBON_VALUES.pricing, input: 1.5, output: 7.5 }, access: "Free and paid API tiers", availability: { status: "active", releasedOn: "2026-11-12", retiresOn: null } },
  };
  for (const model of lineup.entries) {
    const result = enrich(model, docs);
    assert.deepEqual(result.errors, [], model.id);
    onlyFails(result, {});
    for (const name of FIELD_NAMES) assert.deepEqual(result.fields[name]?.value, expected[model.id][name], `${model.id} ${name}`);
    assert.equal(result.fields.pricing?.sourceUrl, model.url);
    assert.equal(result.fields.availability?.sourceUrl, DEPRECATIONS);
    assert.deepEqual(result.fields.availability?.alsoFrom, [model.url]);
  }
});

test("an invented model in an invented family is discovered, is the flagship and is read from its own page", () => {
  const docs = { ...today(), [LINEUP]: fixture("models-invented.md"), [DEPRECATIONS]: fixture("deprecations-invented.md"), [page("gemini-9-xenon")]: fixture("gemini-9-xenon.md") };
  const lineup = lineupOf(docs);
  assert.deepEqual(lineup.entries.map((m) => m.id), ["gemini-9-xenon", "gemini-4-carbon", "gemini-4-neon", "gemini-4-hydrogen"]);
  assert.equal(lineup.flagshipId, "gemini-9-xenon");
  const xenon = lineup.entries[0];
  assert.equal(xenon.name, "Gemini 9 Xenon");
  const result = enrich(xenon, docs);
  onlyFails(result, {});
  assert.deepEqual(result.fields.inputs?.value, ["text", "image", "audio", "pdf", "document"]);
  assert.deepEqual(result.fields.context?.value, { tokens: 2_097_152, kind: "shared" });
  assert.deepEqual(result.fields.output?.value, { tokens: 131_072, extended: 2_097_152 });
  assert.deepEqual(result.fields.reasoning?.value?.levels, ["low", "high"]);
  assert.deepEqual([result.fields.pricing?.value?.input, result.fields.pricing?.value?.output], [6, 30]); // the pricing page has no section for it yet
  assert.deepEqual(result.fields.availability?.value, { status: "active", releasedOn: "2026-12-10", retiresOn: null });

  // A new family section placed above the current one becomes the current lineup.
  const family = change(fixture("models.md"), '## Gemini 4  {% id="gemini-4" %}', [
    '## Gemini 9  {% id="gemini-9" %}', "", '{% card-grid columns="3" %}',
    '  {% card description="Invented." title="Gemini 9 Xenon" variant="model-card" %}', '  {% section class="model-specs" %}', "  *   *Model code* **gemini-9-xenon**", "  {% /section %}",
    '  {% button href="/docs/models/gemini-9-xenon" icon="arrow_forward" variant="icon-primary" /%}', "  {% /card %}", "{% /card-grid %}", "",
    '## All Gemini 9 models  {% id="all-gemini-9-models" %}', "", '{% table variant="model" %}', "  * Model", "  * Endpoint", "", "  ---", "",
    "  * [Gemini 9 Xenon](/docs/models/gemini-9-xenon)", "  * `gemini-9-xenon`", "{% /table %}", "", '## Gemini 4  {% id="gemini-4" %}'].join("\n"));
  const next = lineupOf({ ...docs, [LINEUP]: family });
  assert.deepEqual([next.entries.map((m) => m.id), next.flagshipId], [["gemini-9-xenon"], "gemini-9-xenon"]);
});

test("a damaged pricing section fails only pricing, and keeps the earlier price", () => {
  const model = flagship(), carbon = fixture("gemini-4-carbon.md");
  const surcharge = change(carbon, '  {% tab title="Standard" %}\n  {% table %}', '  {% tab title="Standard" %}\n  Prompts above 200K tokens incur a surcharge of 2x.\n  {% table %}');
  const removed = carbon.slice(0, carbon.indexOf('## Pricing  {% id="pricing" %}'));
  const disagree = changeAfter(fixture("pricing.md"), '## Gemini 4 Carbon  {% id="gemini-4-carbon" %}', "  * Input price\n  * Not available\n  * $4.00", "  * Input price\n  * Not available\n  * $4.50");
  for (const [docs, error] of [
    [{ ...today(), [model.url]: surcharge }, /Unrecognized standard pricing qualifier: "Prompts above 200K tokens incur a surcharge of 2x\."/],
    [{ ...today(), [model.url]: removed }, /Model page has no pricing section/],
    [{ ...today(), [PRICING]: disagree }, /\(\$4 \/ \$20\) and pricing page \(\$4\.5 \/ \$20\) disagree/],
  ] as const) {
    const lineup = lineupOf(docs);
    assert.equal(lineup.flagshipId, "gemini-4-carbon");
    assert.ok(lineup.entries.some((m) => m.id === "gemini-4-carbon"));
    onlyFails(enrich(model, docs), { pricing: error });
    // Starting from a verified profile, the earlier price stays with its own date.
    const verified = enrich(model, today(), {}, t1).fields;
    const later = enrich(model, docs, verified, t2);
    assert.deepEqual({ ...later.fields.pricing, alsoFrom: undefined }, { value: verified.pricing!.value, verifiedAt: t1, sourceUrl: model.url, alsoFrom: undefined, error: later.fields.pricing!.error, failedAt: t2 });
    assert.match(later.fields.pricing!.error ?? "", error);
    assert.equal(fieldDisplay(later.fields.pricing), "kept");
    assert.equal(later.fields.context?.verifiedAt, t2);
  }
});

test("an ID outside the current lineup's cards is never a lineup model", () => {
  const leaked = "gemini-7-krypton", code = "`" + leaked + "`", fence = "```";
  const leakCard = '{% card description="Leaked." title="Gemini 7 Krypton" variant="model-card" %}\n*   *Model code* **' + leaked + '**\n{% button href="/docs/models/' + leaked + '" /%}\n{% /card %}';
  const lineup = fixture("models.md"), grid = '{% card-grid columns="3" %}\n';
  for (const body of [
    change(lineup, grid, grid + "Our next model, [" + code + "](/docs/models/" + leaked + "), is coming soon.\n\n"), // prose in the current section
    change(lineup, grid, grid + "<!--\n" + leakCard + "\n-->\n"), // HTML comment
    change(lineup, grid, grid + "<script>\n" + leakCard + "\n</script>\n"), // script
    change(lineup, grid, grid + fence + "markdoc\n" + leakCard + "\n" + fence + "\n"), // code sample
    change(lineup, "{% card-grid %}\n", "{% card-grid %}\n" + leakCard + "\n"), // older-generation section
    change(lineup, "  * [Gemini 2.0 Flash](/docs/models/gemini-2.0-flash) (Shut down)", "  * [Gemini 7 Krypton](/docs/models/" + leaked + ") (Shut down)\n  * Leaked.\n  * " + code + "\n\n  ---\n\n  * [Gemini 2.0 Flash](/docs/models/gemini-2.0-flash) (Shut down)"), // previous models
    change(lineup, "  `gemini-4-argon` is [deprecated]", "  " + code + " and `gemini-4-argon` are [deprecated]"), // caution callout of the family table
  ]) {
    const result = discover({ ...today(), [LINEUP]: body });
    assert.ok(!result.models.some((m) => m.id === leaked), "leaked ID returned as a model");
    assert.deepEqual(build(result, today()).entries.map((m) => m.id), ["gemini-4-carbon", "gemini-4-neon", "gemini-4-hydrogen"]);
  }
  // A table row of the current family without a card is listed but never published.
  const rowOnly = changeAfter(lineup, "## All Gemini 4 models", "  * [Gemini 4 Live](/docs/models/gemini-4-live)", "  * [Gemini 7 Krypton](/docs/models/" + leaked + ")\n  * " + code + "\n\n  ---\n\n  * [Gemini 4 Live](/docs/models/gemini-4-live)");
  const listed = lineupOf({ ...today(), [LINEUP]: rowOnly });
  const rowEntry = listed.excluded.find((e) => e.id === leaked);
  assert.equal(rowEntry?.held, true);
  assert.match(rowEntry?.reason ?? "", /Its own page could not confirm it: Not fetched/);
  assert.ok(!listed.entries.some((m) => m.id === leaked));
  // A redesigned section of model links is still recorded, first; a page with no family at all throws.
  // (Its "All ... models" rows still list the family.)
  const tiles = discover({ ...today(), [LINEUP]: lineup.replaceAll("{% card ", "{% tile ") });
  assert.deepEqual(tiles.models.slice(0, 3).map((m) => m.id), TODAY_IDS);
  const untabled = discover({ ...today(), [LINEUP]: change(lineup.replaceAll("{% card ", "{% tile "), "## All Gemini 4 models", "## Every Gemini 4 model") });
  assert.deepEqual([untabled.watch[0].position, untabled.watch[0].name, untabled.watch[0].evidence[0].kind], [0, "Gemini 4", "docs-lineup"]);
  assert.throws(() => discover({ ...today(), [LINEUP]: "# Models\n\n## Coming soon\n\nNothing here.\n" }), /no section of cards or models/);
  assert.throws(() => adapter.discover(() => null, seenAt), /not fetched/);
  // Lifecycle and type come from the document's badges and annotations.
  const preview = discover({ ...today(), [LINEUP]: change(lineup, 'title="Gemini 4 Carbon"', 'badge="Preview" title="Gemini 4 Carbon"') });
  assert.equal(preview.models[0].lifecycle, "preview");
  assert.equal(build(preview, today()).flagshipId, "gemini-4-neon");
});

test("unreviewed wording fails one field and names the line", () => {
  const model = flagship(), carbon = fixture("gemini-4-carbon.md"), pricing = fixture("pricing.md");
  const cases: [Record<string, string>, Partial<Record<FieldName, RegExp>>][] = [
    [{ [model.url]: change(carbon, "(PDF, Office, OpenDocument)", "(Office, OpenDocument, Spreadsheet)") }, { inputs: /Unrecognized inputs modality "Documents \(Office, OpenDocument, Spreadsheet\)"/ }],
    [{ [model.url]: change(carbon, "**Output** Text", "**Output** Text, Holograms") }, { outputs: /Unrecognized output modality "Holograms"/ }],
    [{ [model.url]: changeAfter(carbon, '{% tab title="Standard" %}', "  * Grounding with Google Maps\n  * Not available\n  * 5,000 requests per month (free, shared across all Gemini 3 and newer models), then $14 / 1,000\n  search queries.\n\n  ---\n\n  * Used to improve our products\n  * Not available\n  * [No](/docs/terms)\n  {% /table %}\n\n  {% sup %}*{% /sup %} A customer",
      "  * Long-context surcharge\n  * Not available\n  * 2x above 200K tokens\n\n  ---\n\n  * Grounding with Google Maps\n  * Not available\n  * 5,000 requests per month (free, shared across all Gemini 3 and newer models), then $14 / 1,000\n  search queries.\n\n  ---\n\n  * Used to improve our products\n  * Not available\n  * [No](/docs/terms)\n  {% /table %}\n\n  {% sup %}*{% /sup %} A customer") }, { pricing: /Unrecognized standard pricing row: "Long-context surcharge"/ }],
    [{ [model.url]: change(carbon, '## Pricing  {% id="pricing" %}\n', '## Pricing  {% id="pricing" %}\n\nPrices double above 200K input tokens.\n') }, { pricing: /Unrecognized pricing condition: "Prices double above 200K input tokens\."/ }],
    [{ [model.url]: change(carbon, "  Gemini 4 Carbon is not available on the Free tier. Every token", "  Gemini 4 Carbon is not available on the Free tier. Every token above 200K costs twice the normal rate. Every token") }, { pricing: /Unrecognized pricing note: "Every token above 200K costs twice the normal rate\."/, access: /Unrecognized pricing note/ }],
    [{ [PRICING]: change(pricing, "Brings frontier-level intelligence", "Introductory prices end soon. Brings frontier-level intelligence") }, {}], // another model's section
    [{ [PRICING]: change(pricing, "multi-step agents, and long-decode generation up to 1M tokens.", "multi-step agents, and long-decode generation up to 1M tokens. Introductory pricing ends soon.") }, { pricing: /Unrecognized pricing condition: "Introductory pricing ends soon\."/ }],
    [{ [model.url]: change(carbon, "    query performed.\n    \n\n  {% /tab %}\n\n  {% tab title=\"Batch\" %}", "    query performed plus an extra token surcharge.\n    \n\n  {% /tab %}\n\n  {% tab title=\"Batch\" %}") }, { pricing: /Unrecognized standard pricing qualifier: "\* A customer-submitted request/ }],
    [{ [model.url]: carbon.replaceAll("Paid Tier, per 1M tokens in USD", "Paid Tier, per 1K tokens in USD") }, { pricing: /Unrecognized pricing unit or currency/ }],
    [{ [model.url]: change(carbon, '{% tab title="Standard" %}', '{% tab title="Standard pricing" %}') }, { pricing: /Standard pricing tier missing/, access: /Standard pricing tier missing/ }],
    [{ [model.url]: changeAfter(carbon, '{% tab title="Standard" %}', "  * $4.00\n", "  * From $4.00\n") }, { pricing: /Unrecognized price conditions: "From \$4\.00"/ }],
    [{ [model.url]: change(carbon, "65,536 (default synchronous)", "65,536 (default)") }, { output: /Unrecognized output limit: "65,536 \(default\) \/ up to 1,048,576 \(with long decode\)"/ }],
    [{ [model.url]: change(carbon, "**Context window (unified input and output token limit)**", "**Context window (per turn)**") }, { context: /Unrecognized token limit "Context window \(per turn\)"/, output: /Unrecognized token limit/ }],
    [{ [model.url]: change(carbon, "Supported (low, medium, high)", "Supported (up to 32K thinking tokens)") }, { reasoning: /Unrecognized thinking support: "label=Supported \(up to 32K thinking tokens\)/ }],
    [{ [model.url]: change(carbon, "*   Stable: `gemini-4-carbon`", "*   Frozen: `gemini-4-carbon`") }, { availability: /Unrecognized version status "Frozen"/ }],
    [{ [DEPRECATIONS]: change(fixture("deprecations.md"), "  * `gemini-4-carbon`\n  * November 10, 2026", "  * `gemini-4-carbon`\n  * Mid-November 2026") }, { availability: /Unrecognized release date: "Mid-November 2026"/ }],
  ];
  for (const [replace, failing] of cases) onlyFails(enrich(model, { ...today(), ...replace }), failing);
  // Stated changes are read, not failed.
  const preview = enrich(model, { ...today(), [model.url]: change(carbon, "*   Stable: `gemini-4-carbon`", "*   Preview: `gemini-4-carbon`") });
  assert.equal(preview.fields.availability?.value?.status, "preview");
  const retiring = enrich(model, { ...today(), [DEPRECATIONS]: change(fixture("deprecations.md"), "  * November 10, 2026\n  * No shutdown date announced", "  * November 10, 2026\n  * June 1, 2027") });
  // An "earliest possible" shutdown date on a Stable model is not a retirement date and not a deprecation.
  assert.deepEqual(retiring.fields.availability?.value, { status: "active", releasedOn: "2026-11-10", retiresOn: null });
  const scheduled = enrich(model, { ...today(),
    [model.url]: changeAfter(changeAfter(carbon, '{% tab title="Standard" %}', "  * $4.00\n", "  * $2.00 through November 30, 2026. $4.00 starting December 1, 2026.\n"), '{% tab title="Standard" %}', "  * $20.00\n", "  * $10.00 through November 30, 2026. $20.00 starting December 1, 2026.\n"),
    [PRICING]: changeAfter(changeAfter(pricing, '## Gemini 4 Carbon  {% id="gemini-4-carbon" %}', "  * Input price\n  * Not available\n  * $4.00\n", "  * Input price\n  * Not available\n  * $2.00 through November 30, 2026. $4.00 starting December 1, 2026.\n"), '## Gemini 4 Carbon  {% id="gemini-4-carbon" %}', "  * Output price (including thinking tokens)\n  * Not available\n  * $20.00\n", "  * Output price (including thinking tokens)\n  * Not available\n  * $10.00 through November 30, 2026. $20.00 starting December 1, 2026.\n") });
  assert.deepEqual([scheduled.fields.pricing?.value?.input, scheduled.fields.pricing?.value?.changes], [2, [{ effectiveAt: "2026-12-01", input: 4, output: 20 }]]);
  // A page for another model, or under another name, is not read at all.
  const other = enrich(model, { ...today(), [model.url]: change(carbon, "  * `gemini-4-carbon`\n", "  * `gemini-4-other`\n") });
  assert.match(other.identityError ?? "", /Model page is for "`gemini-4-other`"/);
  assert.match(enrich(model, { ...today(), [model.url]: change(carbon, "# Gemini 4 Carbon\n", "# Gemini 4 Carbon Preview\n") }).identityError ?? "", /titled "Gemini 4 Carbon Preview"/);
});

test("the adapter names no model and fetches only the official docs it reads", () => {
  const source = readFileSync("src/lib/lineup/providers/gemini.ts", "utf8");
  const listed = discover(today()).models;
  assert.ok(listed.length >= 3);
  for (const model of listed) for (const word of [model.id, model.name]) assert.ok(!source.includes(word), `source names ${word}`);
  assert.doesNotMatch(source, /gemini-\w/i);
  for (const url of [LINEUP, PRICING, DEPRECATIONS, page("gemini-4-carbon"), page("gemini-3.8-flash")]) assert.equal(adapter.allowed(url), true, url);
  for (const url of [LINEUP + "?hl=en", LINEUP + "#x", LINEUP.replace(/\.md$/, ""), "http://aistudio.google.com/docs/models.md", "https://aistudio.google.com:8443/docs/models.md",
    "https://user@aistudio.google.com/docs/models.md", "https://evil.test/docs/models.md", "https://aistudio.google.com.evil.test/docs/models.md", "https://aistudio.google.com/docs/../prompts/models.md",
    "https://aistudio.google.com/docs/coding-agents.md", "https://aistudio.google.com/docs/changelog.md", "https://aistudio.google.com/docs/models/../agent-setup-prompt.md", "https://ai.google.dev/gemini-api/docs/models", "not a url"])
    assert.equal(adapter.allowed(url), false, url);
});

test("a document that is mostly blank lines is read in linear time", () => {
  const docs = today(), model = flagship(docs), pad = "\n".repeat(60_000);
  const padded = { ...docs, [LINEUP]: change(docs[LINEUP], "## All Gemini 4 models", pad + "## All Gemini 4 models"), [model.url]: change(docs[model.url], "**Inputs**", pad + "**Inputs**").replace("{% tab title=\"Standard\" %}", "{% tab title=\"Standard\" %}" + pad), [PRICING]: docs[PRICING].replace("{% callout", pad + "{% callout") };
  const started = performance.now();
  discover(padded);
  enrich(model, padded);
  assert.ok(performance.now() - started < 2_000, "parser backtracked on a run of newlines");
});

test("a preview-only family above the current one is excluded, and the lineup and flagship are unchanged", () => {
  const docs = { ...today(), [LINEUP]: fixture("models-preview-family.md") };
  const result = discover(docs), lineup = build(result, docs);
  assert.deepEqual(result.models.slice(0, 2).map((m) => [m.position, m.id, m.lifecycle]), [[0, "gemini-10-radon-preview", "preview"], [1, "gemini-10-xenon-preview", "preview"]]);
  assert.deepEqual(lineup.entries.map((m) => m.id), ["gemini-4-carbon", "gemini-4-neon", "gemini-4-hydrogen"]);
  assert.equal(lineup.flagshipId, "gemini-4-carbon");
  assert.deepEqual(lineup.excluded.slice(0, 2), [
    { id: "gemini-10-radon-preview", name: "Gemini 10 Radon", reason: "Provider marks it preview", held: false, position: 0 },
    { id: "gemini-10-xenon-preview", name: "Gemini 10 Xenon", reason: "Provider marks it preview", held: false, position: 1 },
  ]);
  // Families after the chosen one (older generations) are not returned.
  assert.ok(!result.models.some((m) => m.id === "gemini-3.8-flash"));
  assert.deepEqual(discover(today()).models.map((m) => m.id), ["gemini-4-carbon", "gemini-4-neon", "gemini-4-hydrogen", "gemini-4-live", "gemini-4-live-translate", "gemini-4-argon"]);
});

// ---- Confirmation from the model's own page -----------------------------------

const xenonDocs = (over: Record<string, string> = {}) => ({ ...today(), [LINEUP]: fixture("models-invented.md"), [DEPRECATIONS]: fixture("deprecations-invented.md"), [page("gemini-9-xenon")]: fixture("gemini-9-xenon.md"), ...over });
/** An invented model page in Google's real format, derived from the invented Xenon page. */
const inventedPage = (id: string, name: string, status = "Stable") => fixture("gemini-9-xenon.md").replaceAll("Gemini 9 Xenon", name).replaceAll("gemini-9-xenon", id).replace("*   Stable: `" + id + "`", "*   " + status + ": `" + id + "`");
const TODAY_IDS = ["gemini-4-carbon", "gemini-4-neon", "gemini-4-hydrogen"];

test("a first-listed model whose own page states Preview is excluded as stated, not held", () => {
  const docs = xenonDocs({ [page("gemini-9-xenon")]: inventedPage("gemini-9-xenon", "Gemini 9 Xenon", "Preview") });
  const lineup = lineupOf(docs);
  assert.deepEqual([lineup.entries.map((m) => m.id), lineup.flagshipId], [TODAY_IDS, "gemini-4-carbon"]);
  assert.deepEqual(lineup.excluded[0], { id: "gemini-9-xenon", name: "Gemini 9 Xenon", reason: "Provider marks it preview", held: false, position: 0 });
});

test("a first-listed model whose page is silent, missing or another model's page is held", () => {
  const silent = fixture("gemini-9-xenon.md").replace("*   Stable: `gemini-9-xenon`", "*   See the changelog.");
  for (const [docs, reason] of [
    [xenonDocs({ [page("gemini-9-xenon")]: silent }), /^Its own page does not state that it is generally available$/],
    [(() => { const d = xenonDocs(); delete d[page("gemini-9-xenon")]; return d; })(), /^Its own page could not confirm it: Not fetched/],
    [xenonDocs({ [page("gemini-9-xenon")]: fixture("gemini-4-carbon.md") }), /^Its own page could not confirm it: Model page is titled "Gemini 4 Carbon"/],
    [xenonDocs({ [page("gemini-9-xenon")]: fixture("gemini-9-xenon.md").replace("# Gemini 9 Xenon\n", "# Gemini 9 Xenon\n").replace("  * `gemini-9-xenon`\n", "  * `gemini-9-krypton`\n") }), /Model page is for "`gemini-9-krypton`"/],
  ] as const) {
    const lineup = lineupOf(docs);
    assert.deepEqual([lineup.entries.map((m) => m.id), lineup.flagshipId], [TODAY_IDS, "gemini-4-carbon"]);
    assert.equal(lineup.excluded[0].id, "gemini-9-xenon");
    assert.equal(lineup.excluded[0].held, true);
    assert.match(lineup.excluded[0].reason, reason);
    assert.equal(heldEntries(lineup)[0].id, "gemini-9-xenon");
  }
  // Unreviewed badge wording on the card holds the entry for a person, even with a Stable page.
  const badged = lineupOf(xenonDocs({ [LINEUP]: change(fixture("models-invented.md"), 'title="Gemini 9 Xenon"', 'badge="Coming soon" title="Gemini 9 Xenon"') }));
  assert.equal(badged.flagshipId, "gemini-4-carbon");
  assert.deepEqual([badged.excluded[0].id, badged.excluded[0].held], ["gemini-9-xenon", true]);
  assert.match(badged.excluded[0].reason, /unreviewed badge "Coming soon"/);
});

test("free text in a lineup entry: a status statement holds it, ordinary prose is nothing", () => {
  const lineup = fixture("models-invented.md");
  for (const body of [
    change(lineup, 'title="Gemini 9 Xenon"', 'title="Gemini 9 Xenon Preview"'),
    change(lineup, "Our deepest reasoning model yet, for long-horizon research and engineering.", "Gemini 9 Xenon is currently in preview."),
    change(lineup, "Our deepest reasoning model yet, for long-horizon research and engineering.", "Our deepest reasoning model yet, for approved organizations."),
    change(lineup, "Our deepest reasoning model yet, for long-horizon research and engineering.", "Gemini 9 Xenon is available only to verified organizations."),
  ]) {
    const docs = xenonDocs({ [LINEUP]: body }), result = discover(docs), built = build(result, docs);
    assert.deepEqual([result.models[0].lifecycle, typeof result.models[0].undecided], ["unknown", "string"]);
    assert.deepEqual([built.entries.map((m) => m.id), built.flagshipId], [TODAY_IDS, "gemini-4-carbon"]);
    assert.deepEqual([built.excluded[0].id, built.excluded[0].held], ["gemini-9-xenon", true]);
    assert.match(built.excluded[0].reason, /^(?:Its lineup entry says something this site cannot classify: |Its ID or name carries the lifecycle word "preview")/);
  }
  // Ordinary prose with lifecycle vocabulary states nothing: today's flagship stays, nothing is held.
  for (const [from, to] of [
    ["built for complex software engineering,", "built for modernizing legacy codebases, complex software engineering,"],
    ["built for complex software engineering,", "built for complex software engineering (it supports an Ultrafast mode in beta),"],
  ]) {
    const docs = { ...today(), [LINEUP]: change(fixture("models.md"), from, to) }, built = lineupOf(docs);
    assert.deepEqual([built.entries.map((m) => m.id), built.flagshipId, heldEntries(built)], [TODAY_IDS, "gemini-4-carbon", []]);
  }
}
);

test("a family in an unknown card variant, or with a reworded table heading, does not vanish", () => {
  const lineup = fixture("models.md");
  // Another card variant: IDs come from the family table's rows for the same model page.
  const tiles = discover({ ...today(), [LINEUP]: lineup.replaceAll('variant="model-card"', 'variant="tile"') });
  assert.deepEqual(tiles.models.slice(0, 3).map((m) => m.id), TODAY_IDS);
  assert.deepEqual(lineupOf({ ...today(), [LINEUP]: lineup.replaceAll('variant="model-card"', 'variant="tile"') }).entries.map((m) => m.id), TODAY_IDS);
  // A card whose page slug differs from its model code keeps its code as ID and its link as page.
  const slugged = discover({ ...today(), [LINEUP]: change(lineup, '{% button href="/docs/models/gemini-4-carbon" icon', '{% button href="https://aistudio.google.com/docs/models/carbon-4.md" icon') });
  assert.deepEqual([slugged.models[0].id, slugged.models[0].url], ["gemini-4-carbon", "https://aistudio.google.com/docs/models/carbon-4.md"]);
  // Code label and table heading both reworded: nothing readable, so a lineup watch entry for the
  // section first, one per card, and the next family after them.
  const bare = change(lineup.replaceAll("*Model code*", "*Endpoint*"), "## All Gemini 4 models", "## Every Gemini 4 model");
  const unread = discover({ ...today(), [LINEUP]: bare });
  assert.deepEqual(unread.watch.slice(0, 2).map((w) => [w.position, w.name, w.reason]), [
    [0, "Gemini 4", 'Section "Gemini 4" above the current family could not be read as a model family'],
    [1, "Gemini 4 Carbon", 'Card in "Gemini 4" without a readable model ID'],
  ]);
  assert.ok(unread.watch.every((w) => w.evidence[0].kind === "docs-lineup"));
  assert.equal(unread.models[0].id, "gemini-3.8-flash");
  // A reworded table heading loses the annotations, not the models: the pages still decide.
  const reworded = lineupOf({ ...today(), [LINEUP]: change(lineup, "## All Gemini 4 models", "## Every Gemini 4 model") });
  assert.deepEqual([reworded.entries.map((m) => m.id), reworded.flagshipId], [TODAY_IDS, "gemini-4-carbon"]);
});

// ---- A new family above today's ------------------------------------------------

type Invented = { id: string; name: string; badge?: string; status: string };
function familyAbove(cards: Invented[]): Record<string, string> {
  const card = (c: Invented) => [`  {% card ${c.badge ? `badge="${c.badge}" ` : ""}description="Invented." title="${c.name}" variant="model-card" %}`, '  {% section class="model-specs" %}', `  *   *Model code* **${c.id}**`, "  {% /section %}",
    `  {% button href="/docs/models/${c.id}" icon="arrow_forward" variant="icon-primary" /%}`, "  {% /card %}"].join("\n");
  const row = (c: Invented) => "  * [" + c.name + "](/docs/models/" + c.id + ")" + (c.badge ? " (" + c.badge + ")" : "") + "\n  * `" + c.id + "`";
  const block = ['## Gemini 11  {% id="gemini-11" %}', "", '{% card-grid columns="3" %}', ...cards.map(card), "{% /card-grid %}", "", '## All Gemini 11 models  {% id="all-gemini-11-models" %}', "",
    '{% table variant="model" %}', "  * Model", "  * Endpoint", "", ...cards.flatMap((c) => ["  ---", "", row(c), ""]), "{% /table %}", "", ""].join("\n");
  const docs: Record<string, string> = { ...today(), [LINEUP]: change(fixture("models.md"), '## Gemini 4  {% id="gemini-4" %}', block + '## Gemini 4  {% id="gemini-4" %}') };
  for (const c of cards) docs[page(c.id)] = inventedPage(c.id, c.name, c.status);
  return docs;
}

test("a new family above today's: what is published in each case", () => {
  // (a) only preview cards, marked as preview on the lineup page: skipped as a family, recorded, today's lineup stays.
  const marked = lineupOf(familyAbove([{ id: "gemini-11-argon", name: "Gemini 11 Argon", badge: "Preview", status: "Preview" }, { id: "gemini-11-boron", name: "Gemini 11 Boron", badge: "Preview", status: "Preview" }]));
  assert.deepEqual([marked.entries.map((m) => m.id), marked.flagshipId], [TODAY_IDS, "gemini-4-carbon"]);
  assert.deepEqual(marked.excluded.slice(0, 2).map((e) => [e.id, e.held, e.reason]), [["gemini-11-argon", false, "Provider marks it preview"], ["gemini-11-boron", false, "Provider marks it preview"]]);
  // (a') only preview cards that the lineup page does not mark: that family is taken as current, its pages
  // say Preview, so no model is publishable; assertUsableLineup fails and the stored lineup stays.
  const silent = lineupOf(familyAbove([{ id: "gemini-11-argon", name: "Gemini 11 Argon", status: "Preview" }, { id: "gemini-11-boron", name: "Gemini 11 Boron", status: "Preview" }]));
  assert.deepEqual(silent.entries, []);
  assert.deepEqual(silent.excluded.map((e) => [e.id, e.held]), [["gemini-11-argon", false], ["gemini-11-boron", false]]);
  assert.throws(() => assertUsableLineup(silent), /no generally available text model/);
  // (b) one stable card and several preview cards: the stable one is the whole lineup and the flagship.
  const mixed = lineupOf(familyAbove([{ id: "gemini-11-argon", name: "Gemini 11 Argon", badge: "Preview", status: "Preview" }, { id: "gemini-11-boron", name: "Gemini 11 Boron", status: "Stable" }, { id: "gemini-11-carbon", name: "Gemini 11 Carbon", badge: "Preview", status: "Preview" }]));
  assert.deepEqual([mixed.entries.map((m) => m.id), mixed.flagshipId], [["gemini-11-boron"], "gemini-11-boron"]);
  assert.ok(!mixed.excluded.some((e) => TODAY_IDS.includes(e.id)), "older family is not returned");
  // (c) all stable: the new family replaces today's.
  const stable = lineupOf(familyAbove([{ id: "gemini-11-argon", name: "Gemini 11 Argon", status: "Stable" }, { id: "gemini-11-boron", name: "Gemini 11 Boron", status: "Stable" }]));
  assert.deepEqual([stable.entries.map((m) => m.id), stable.flagshipId], [["gemini-11-argon", "gemini-11-boron"], "gemini-11-argon"]);
});

// ---- Linear time on hostile documents ------------------------------------------

test("2 MiB hostile documents are read in linear time by discovery, confirmation and every field", () => {
  const size = 2 * 1024 * 1024;
  const fill = (unit: string) => unit.repeat(Math.ceil(size / unit.length)).slice(0, size);
  const cases: Record<string, string> = {
    "one line of #": fill("#"), "unclosed comment": "<!--" + fill("a"), "unclosed fence": "\x60\x60\x60\n" + fill("x\n"), "one table row of |": "| " + fill("|"),
    "repeated [a](": fill("[a]("), "spaces": fill(" "), "repeated {% card ": fill('{% card title="'), "repeated **": fill("  * **a** "),
  };
  const base = today(), model = discover(base).models[0];
  for (const [name, payload] of Object.entries(cases)) {
    const started = performance.now();
    // Alone, and inside today's documents where the parsers look.
    for (const docs of [
      { [LINEUP]: payload, [model.url]: payload, [PRICING]: payload, [DEPRECATIONS]: payload },
      { [LINEUP]: base[LINEUP].replace('{% card-grid columns="3" %}', '{% card-grid columns="3" %}\n' + payload), [model.url]: base[model.url].replace("**Inputs**", payload + "\n**Inputs**"), [PRICING]: base[PRICING].replace("{% callout", payload + "\n{% callout"), [DEPRECATIONS]: base[DEPRECATIONS].replace("{% table %}", "{% table %}\n" + payload) },
      { ...base, [model.url]: base[model.url].replace('{% tab title="Standard" %}', '{% tab title="Standard" %}\n' + payload) },
    ]) {
      try { discover(docs); } catch { /* time is the point */ }
      try { adapter.confirm(context(model, docs)); } catch { /* time is the point */ }
      enrich(model, docs);
    }
    assert.ok(performance.now() - started < 2_000, `${name}: ${Math.round(performance.now() - started)} ms`);
  }
});

// ---- Round 3: unread sections, page statements, dates and dated prices --------

const todayLineup = () => { const docs = today(); return lineupOf(docs); };
const previousOf = (lineup: ReturnType<typeof lineupOf>) => ({ entries: lineup.entries, flagshipId: lineup.flagshipId });
const above = (block: string) => change(fixture("models.md"), '## Gemini 4  {% id="gemini-4" %}', block + '\n## Gemini 4  {% id="gemini-4" %}');

test("a family above the current one that cannot be read is recorded first and held; the flagship stays", () => {
  const previous = previousOf(todayLineup());
  for (const block of [
    // Link cards like today's second family, with no family table yet.
    ['## Gemini 11  {% id="gemini-11" %}', "", "{% card-grid %}", '  {% card badge="New" description="Invented." href="/docs/models/gemini-11-pro" title="Gemini 11 Pro" variant="model" /%}', "{% /card-grid %}", ""].join("\n"),
    // A table-only family, the format an older family uses today.
    ['## Gemini 11  {% id="gemini-11" %}', "", '{% table variant="model" %}', "  * Model", "  * Description", "  * Endpoint", "", "  ---", "", "  * [Gemini 11 Pro](/docs/models/gemini-11-pro)", "  * Invented.", "  * `gemini-11-pro`", "{% /table %}", ""].join("\n"),
  ]) {
    const docs = { ...today(), [LINEUP]: above(block) }, result = discover(docs), lineup = build(result, docs);
    assert.deepEqual([result.watch[0].position, result.watch[0].name, result.watch[0].evidence[0].kind], [0, "Gemini 11", "docs-lineup"]);
    assert.deepEqual([lineup.entries.map((m) => m.id), lineup.flagshipId], [TODAY_IDS, "gemini-4-carbon"]);
    assert.ok(heldEntries(lineup).some((e) => e.position === 0 && /Gemini 11/.test(e.reason)));
    assert.doesNotThrow(() => assertUsableLineup(lineup, previous));
  }
});

test("an unreadable first family never falls through to an older one: the flagship guard keeps the stored lineup", () => {
  const previous = previousOf(todayLineup());
  const bare = change(fixture("models.md").replaceAll("*Model code*", "*Endpoint*"), "## All Gemini 4 models", "## Every Gemini 4 model");
  const docs = { ...today(), [LINEUP]: bare, [page("gemini-3.8-flash")]: inventedPage("gemini-3.8-flash", "Gemini 3.8 Flash") };
  const lineup = build(discover(docs), docs);
  assert.equal(lineup.flagshipId, "gemini-3.8-flash", "the older family's Stable page alone would publish it");
  assert.throws(() => assertUsableLineup(lineup, previous), /Flagship would change to gemini-3\.8-flash while .* is listed above it and undecided/);
});

test("status statements on the model page or the lineup hold the model; only the Versions line states", () => {
  const carbon = fixture("gemini-4-carbon.md"), intro = "## Documentation  {% id=\"documentation\" %}";
  const callout = (text: string) => change(carbon, intro, '{% callout type="caution" %}\n  ' + text + "\n\n{% /callout %}\n\n" + intro);
  const prose = (text: string) => change(carbon, intro, text + "\n\n" + intro);
  const withPage = (body: string) => ({ ...today(), [page("gemini-4-carbon")]: body });
  const previous = previousOf(todayLineup());
  // A deprecation callout naming this model holds it: shown while published, and never stated out.
  const deprecated = withPage(callout("`gemini-4-carbon` is deprecated. Update your model string to `gemini-4-neon`."));
  const stored = runWith(deprecated, previous);
  assert.deepEqual([stored.error, stored.lineup.flagshipId, stored.lineup.entries.map((m) => m.id)], [null, "gemini-4-carbon", TODAY_IDS]);
  assert.deepEqual([stored.lineup.excluded[0].id, stored.lineup.excluded[0].held, stored.lineup.excluded[0].shown], ["gemini-4-carbon", true, true]);
  assert.match(stored.lineup.excluded[0].reason, /states its status in a callout: "`gemini-4-carbon` is deprecated\."/);
  const firstRun = runWith(deprecated);
  assert.deepEqual([firstRun.lineup.excluded[0].id, firstRun.lineup.excluded[0].held], ["gemini-4-carbon", true]);
  // A callout about another model on this page says nothing about this one.
  assert.deepEqual(heldEntries(runWith(withPage(callout("`gemini-4-argon` is deprecated. Use `gemini-4-carbon` instead.")), previous).lineup), []);
  // Prose status and access statements hold the model, quoting the sentence.
  for (const [body, quoted] of [
    [prose("It is currently in preview."), /states its status in prose: "It is currently in preview\."/],
    [prose("Gemini 4 Carbon is available only to verified organizations."), /states its status in prose: "Gemini 4 Carbon is available only to verified organizations\."/],
    [callout("Gemini 4 Carbon is available only to verified organizations."), /states its status in a callout: "Gemini 4 Carbon is available only/],
  ] as const) {
    const lineup = build(discover(withPage(body)), withPage(body));
    assert.deepEqual([lineup.excluded[0].id, lineup.excluded[0].held], ["gemini-4-carbon", true]);
    assert.match(lineup.excluded[0].reason, quoted);
    const fields = enrich(discover(today()).models[0], withPage(body)).fields;
    assert.match(fields.access?.error ?? "", quoted);
    assert.match(fields.availability?.error ?? "", quoted);
  }
  // Ordinary prose with lifecycle words on the page states nothing.
  assert.equal(lineupOf(withPage(prose("Teams use it for modernizing legacy codebases, and it supports an Ultrafast mode in beta."))).flagshipId, "gemini-4-carbon");
  // A status statement in the lineup's family callout naming this model makes it undecided, never stated.
  const lineupCallout = change(fixture("models.md"), "  `gemini-4-argon` is [deprecated]", "  `gemini-4-carbon` is deprecated. `gemini-4-argon` is [deprecated]");
  const listed = discover({ ...today(), [LINEUP]: lineupCallout });
  assert.deepEqual(listed.models.slice(0, 2).map((m) => [m.id, m.lifecycle, typeof m.undecided]), [["gemini-4-carbon", "unknown", "string"], ["gemini-4-neon", "unknown", "undefined"]]);
  // The Versions line is the page's own status field: Deprecated there plus a shutdown date gives retiresOn.
  const dated = change(fixture("deprecations.md"), "  * November 10, 2026\n  * No shutdown date announced", "  * November 10, 2026\n  * June 1, 2027");
  const model = discover(today()).models[0];
  const retiring = enrich(model, { ...withPage(change(carbon, "*   Stable: `gemini-4-carbon`", "*   Deprecated: `gemini-4-carbon`")), [DEPRECATIONS]: dated });
  assert.deepEqual(retiring.fields.availability?.value, { status: "deprecated", releasedOn: "2026-11-10", retiresOn: "2027-06-01" });
  assert.deepEqual(adapter.confirm(context(model, withPage(change(carbon, "*   Stable: `gemini-4-carbon`", "*   Deprecated: `gemini-4-carbon`")))), { lifecycle: "deprecated", modelClass: "chat" });
});

test("text about something else never removes today's flagship (review A1)", () => {
  const carbon = fixture("gemini-4-carbon.md"), table = '{% table variant="model" %}';
  const abovePage = (text: string) => change(carbon, table, '{% callout type="note" %}\n  ' + text + "\n\n{% /callout %}\n\n" + table);
  const previous = previousOf(todayLineup());
  const carbonCard = 'title="Gemini 4 Carbon" variant="model-card" %}\n  {% section class="model-specs" %}\n';
  const cases: [string, Record<string, string>, boolean][] = [
    ["callout naming another model without backticks", { [page("gemini-4-carbon")]: abovePage("This model replaces Gemini 4 Argon, which is deprecated.") }, false],
    ["lineup callout mentioning the flagship's ID", { [LINEUP]: change(fixture("models.md"), "  `gemini-4-argon` is [deprecated]", "  Switch to `gemini-4-carbon` now: `gemini-4-argon` is [deprecated]") }, false],
    ["feature callout", { [page("gemini-4-carbon")]: abovePage("Tool retrieval is in preview.") }, false],
    ["tier callout above the spec table", { [page("gemini-4-carbon")]: abovePage("The Gemini API Contributor Tier is offered as a private preview on an invite-only basis.") }, false],
    ["unreviewed annotation", { [LINEUP]: change(fixture("models.md"), "[Gemini 4 Carbon](/docs/models/gemini-4-carbon)", "[Gemini 4 Carbon](/docs/models/gemini-4-carbon) (Paid tier only)") }, true],
    ["unreviewed API line", { [LINEUP]: change(fixture("models.md"), carbonCard, carbonCard + "  *   *API* **Interactions API, generateContent**\n") }, true],
  ];
  for (const [what, edit, held] of cases) {
    const docs = { ...today(), ...edit };
    const stored = runWith(docs, previous);
    assert.deepEqual([stored.error, stored.lineup.flagshipId, stored.lineup.entries.map((m) => m.id)], [null, "gemini-4-carbon", TODAY_IDS], what);
    assert.deepEqual(heldEntries(stored.lineup).map((e) => [e.id, e.shown]), held ? [["gemini-4-carbon", true]] : [], what);
    assert.ok(!stored.lineup.excluded.some((e) => e.id === "gemini-4-carbon" && !e.held), what);
    // First run: the model may be held, but nothing is confirmed in its place by the misread text.
    const first = runWith(docs);
    assert.deepEqual(first.lineup.entries.map((m) => m.id), held ? TODAY_IDS.slice(1) : TODAY_IDS, what);
    assert.deepEqual(heldEntries(first.lineup).map((e) => e.id), held ? ["gemini-4-carbon"] : [], what);
    if (!held) assert.deepEqual(adapter.confirm(context(discover(docs).models[0], docs)), { lifecycle: "ga", modelClass: "chat" }, what);
  }
  // Hydrogen's own tier callout, moved above its spec table, cannot make it preview.
  const hydrogen = fixture("gemini-4-hydrogen.md"), tier = hydrogen.indexOf('{% callout type="note" %}\n  The Gemini API Contributor Tier');
  const box = hydrogen.slice(tier, hydrogen.indexOf("{% /callout %}", tier) + 14);
  const moved = { ...today(), [page("gemini-4-hydrogen")]: change(hydrogen.replace(box, () => ""), table, box + "\n\n" + table) };
  const model = discover(moved).models.find((m) => m.id === "gemini-4-hydrogen")!;
  assert.deepEqual(adapter.confirm(context(model, moved)), { lifecycle: "ga", modelClass: "chat" });
});

test("every current card gains an API line: the stored lineup stays, and a first run publishes no older family", () => {
  const lineup = fixture("models.md").replaceAll('variant="model-card" %}\n  {% section class="model-specs" %}\n', 'variant="model-card" %}\n  {% section class="model-specs" %}\n  *   *API* **Interactions API, generateContent**\n');
  const docs = { ...today(), [LINEUP]: lineup, [page("gemini-3.8-flash")]: inventedPage("gemini-3.8-flash", "Gemini 3.8 Flash") };
  const result = discover(docs);
  assert.ok(!result.models.some((m) => m.id.startsWith("gemini-3")), "discovery stops at the undecided family");
  const stored = runWith(docs, previousOf(todayLineup()));
  assert.deepEqual([stored.error, stored.lineup.flagshipId, stored.lineup.entries.map((m) => m.id)], [null, "gemini-4-carbon", TODAY_IDS]);
  assert.deepEqual(heldEntries(stored.lineup).filter((e) => e.shown).map((e) => e.id), TODAY_IDS);
  // First run: nothing is publishable, so the run fails and nothing is stored.
  const first = runWith(docs);
  assert.deepEqual([first.lineup.entries, first.error], [[], "Lineup document lists no generally available text model"]);
});

test("a card above the first heading or a stray link inside the family is held; a link in introductory prose is not an entry", () => {
  const card = '{% card description="Our newest model." title="Gemini 12 Radon" variant="model-card" %}\n  *   *Model code* **gemini-12-radon**\n  {% button href="/docs/models/gemini-12-radon" /%}\n{% /card %}\n';
  const intro = change(fixture("models.md"), "[Latest Gemini models](/docs/latest-model).\n", "[Latest Gemini models](/docs/latest-model).\n\n" + card);
  const prose = change(fixture("models.md"), "[Latest Gemini models](/docs/latest-model).\n", "[Latest Gemini models](/docs/latest-model). New: [Gemini 12 Radon](/docs/models/gemini-12-radon).\n");
  const inSection = change(fixture("models.md"), '## Gemini 4  {% id="gemini-4" %}\n', '## Gemini 4  {% id="gemini-4" %}\n\nNew: [Gemini 12 Radon](/docs/models/gemini-12-radon.md)\n');
  const previous = previousOf(todayLineup());
  for (const [body, ids] of [[intro, [""]], [prose, []], [inSection, ["gemini-12-radon"]]] as const) {
    const docs = { ...today(), [LINEUP]: body }, result = discover(docs);
    assert.deepEqual(result.watch.map((w) => [w.id, w.position, w.evidence[0].kind]), ids.map((id, i) => [id, i, "docs-lineup"]));
    assert.ok(result.models.every((m) => m.position >= ids.length));
    const stored = runWith(docs, previous);
    assert.deepEqual([stored.error, stored.lineup.flagshipId, stored.lineup.entries.map((m) => m.id)], [null, "gemini-4-carbon", TODAY_IDS]);
    assert.deepEqual(heldEntries(stored.lineup).map((e) => e.id), ids);
  }
  assert.equal(discover({ ...today(), [LINEUP]: inSection }).watch[0].url, page("gemini-12-radon"));
});

test("a dated price change announced outside the price tables fails pricing only", () => {
  const model = discover(today()).models[0], intro = "## Documentation  {% id=\"documentation\" %}";
  const notice = change(fixture("gemini-4-carbon.md"), intro, '{% callout type="note" %}\n  Starting January 1, 2027, input costs $16 per 1M tokens.\n\n{% /callout %}\n\n' + intro);
  onlyFails(enrich(model, { ...today(), [model.url]: notice }), { pricing: /Unrecognized dated price statement: "Starting January 1, 2027, input costs \$16 per 1M tokens\."/ });
  const shared = changeAfter(fixture("pricing.md"), '## Gemini 4 Carbon  {% id="gemini-4-carbon" %}', "{% hr /%}", "{% hr /%}\n\nOn March 1, 2027 the input price becomes $5.\n");
  onlyFails(enrich(model, { ...today(), [PRICING]: shared }), { pricing: /Unrecognized (?:dated price statement|pricing condition)/ });
});

// ---- Round 5: output type, links in callouts, wording, measured linear time --------

test("output type: no text output is not a text model; text plus another output is held, never excluded quietly (review A2)", () => {
  const imageCard = '  {% card description="Image generation and editing." title="Gemini 4 Photon" variant="model-card" %}\n  {% section class="model-specs" %}\n  *   *Model code* **gemini-4-photon**\n\n  {% /section %}\n  {% button href="/docs/models/gemini-4-photon" /%}\n  {% /card %}\n\n';
  const grid = '{% card-grid columns="3" %}\n';
  const lineup = change(fixture("models.md"), grid, grid + imageCard);
  const photon = (output: string, inputs?: string) => {
    let body = inventedPage("gemini-4-photon", "Gemini 4 Photon").replace("**Output** Text", "**Output** " + output);
    if (inputs) body = body.replace(/\*\*Inputs\*\* [^\n]*/, "**Inputs** " + inputs);
    return { ...today(), [LINEUP]: lineup, [page("gemini-4-photon")]: body };
  };
  const previous = previousOf(todayLineup());
  for (const [output, inputs, modelClass] of [["Image and Text", undefined, "unknown"], ["Text, Image", undefined, "unknown"], ["Text and images", undefined, "unknown"], ["Text, Audio", undefined, "unknown"], ["Audio", undefined, "other"], ["Image", undefined, "other"], ["Text", "Audio", "unknown"], ["Text (with images)", undefined, "unknown"]] as const) {
    const docs = photon(output, inputs), model = discover(docs).models[0];
    assert.equal(model.id, "gemini-4-photon");
    assert.deepEqual(adapter.confirm(context(model, docs)), { lifecycle: "ga", modelClass }, output);
    for (const run of [runWith(docs), runWith(docs, previous)]) {
      assert.deepEqual([run.error, run.lineup.flagshipId, run.lineup.entries.map((m) => m.id)], [null, "gemini-4-carbon", TODAY_IDS], output);
      const entry = run.lineup.excluded.find((e) => e.id === "gemini-4-photon")!;
      assert.deepEqual([entry.held, entry.reason === "Not a general text model"], modelClass === "other" ? [false, true] : [true, false], output);
    }
  }
});

test("a link in a callout, or to a model the page files elsewhere, is not a lineup entry (review B7)", () => {
  const argon = "  `gemini-4-argon` is [deprecated]";
  for (const body of [
    change(fixture("models.md"), argon, "  Migrate to [Gemini 3.8 Flash](/docs/models/gemini-3.8-flash) or [Gemini 12 Radon](/docs/models/gemini-12-radon) for lower cost. " + argon.trim()),
    change(fixture("models.md"), '## Gemini 4  {% id="gemini-4" %}\n', '## Gemini 4  {% id="gemini-4" %}\n\nFor lower cost, see [Gemini 3.8 Flash](/docs/models/gemini-3.8-flash).\n'),
  ]) {
    const docs = { ...today(), [LINEUP]: body }, result = discover(docs);
    assert.deepEqual(result.watch, []);
    const run = runWith(docs, previousOf(todayLineup()));
    assert.deepEqual([run.error, run.lineup.flagshipId, heldEntries(run.lineup)], [null, "gemini-4-carbon", []]);
  }
});

test("status wording: public preview and allowlists hold; limits on regions or sizes do not (review B6)", () => {
  const carbon = fixture("gemini-4-carbon.md"), intro = "## Documentation  {% id=\"documentation\" %}";
  const withProse = (text: string) => ({ ...today(), [page("gemini-4-carbon")]: change(carbon, intro, text + "\n\n" + intro) });
  for (const text of ["Gemini 4 Carbon is available in public preview.", "Gemini 4 Carbon is available to allowlisted customers.", "This model is available only to approved organizations."]) {
    const lineup = lineupOf(withProse(text));
    assert.deepEqual([lineup.excluded[0].id, lineup.excluded[0].held], ["gemini-4-carbon", true], text);
  }
  for (const text of ["Gemini 4 Carbon is limited to certain regions.", "Gemini 4 Carbon is limited to enterprise-grade image sizes.", "Image inputs are limited to certain regions."]) {
    const lineup = lineupOf(withProse(text));
    assert.deepEqual([lineup.flagshipId, heldEntries(lineup)], ["gemini-4-carbon", []], text);
  }
});

test("2 MiB lineup sections of many rows, links, callouts, columns and cards are read in linear time", () => {
  // Each shape at 512 KiB and at 2 MiB, in the family table's section, in an older family and above
  // every heading: four times the input must take well under sixteen times as long (not quadratic).
  const fill = (unit: (i: number) => string, size: number) => { const parts: string[] = []; let length = 0; for (let i = 0; length < size; i++) { const part = unit(i); parts.push(part); length += part.length; } return parts.join(""); };
  const table = (rows: string) => "{% table %}\n" + rows + "{% /table %}\n";
  const row = (i: number) => `  * \x60m-${i}\x60\n  * [M ${i}](/docs/models/m-${i})\n  ---\n`;
  const shapes: Record<string, (size: number) => string> = {
    "many family table rows": (size) => table(fill(row, size)),
    "many unfiled links": (size) => fill((i) => `See [M ${i}](/docs/models/m-${i}).\n`, size),
    "many callouts naming models": (size) => fill((i) => `{% callout %}\n\x60m-${i}\x60 is deprecated.\n{% /callout %}\n`, size * 0.75) + table(fill(row, size / 4)),
    "one row of many columns": (size) => table(fill(() => "  * x\n", size)),
    "many cards": (size) => fill((i) => `{% card title="M ${i}" href="/docs/models/m-${i}" /%}\n`, size),
    "repeated {% button ": (size) => "{% card title=\"M\" %}\n" + fill(() => "{% button ", size) + "%}\n{% /card %}\n",
    "repeated {% card %}": (size) => fill(() => "{% card %}\n", size),
  };
  const all = '## All Gemini 4 models  {% id="all-gemini-4-models" %}\n', older = '## Gemini 3  {% id="gemini-3" %}\n';
  const previous = previousOf(todayLineup());
  const timed = (payload: string) => {
    const started = performance.now();
    for (const body of [change(fixture("models.md"), all, all + payload + "\n"), change(fixture("models.md"), older, older + payload + "\n"), payload + "\n" + fixture("models.md")]) {
      try { runWith({ ...today(), [LINEUP]: body }, previous); } catch { /* time is the point */ }
    }
    return performance.now() - started;
  };
  for (const [name, shape] of Object.entries(shapes)) {
    const small = timed(shape(512 * 1024)), large = timed(shape(2 * 1024 * 1024));
    assert.ok(large < 6_000 && large < 10 * small + 200, `${name}: ${Math.round(small)} ms, then ${Math.round(large)} ms`);
  }
});

// ---- Round 6: introduction links, agreement on deprecation, wording --------

/** Today's lineup without Hydrogen's card and table row. */
const withoutHydrogen = (body: string) => {
  const title = body.indexOf('title="Gemini 4 Hydrogen"'), start = body.lastIndexOf("  {% card ", title), end = body.indexOf("{% /card %}\n", title) + 12;
  const row = "  * [Gemini 4 Hydrogen](/docs/models/gemini-4-hydrogen)\n  * \x60gemini-4-hydrogen\x60\n\n  ---\n\n";
  return change(body.slice(0, start) + body.slice(end), row, "");
};
const introLinks = (body: string, slug: string, name: string) => change(body, "[Latest Gemini models](/docs/latest-model).\n", `[Latest Gemini models](/docs/latest-model). For everyday work, try [${name}](/docs/models/${slug}).\n`);

test("introduction prose that lags the lineup is not an entry and never moves the flagship (round 6 item 3, round 7 policy)", () => {
  const previous = previousOf(todayLineup());
  // (a) A published lower model leaves the list while the introduction still links it: the link is
  // not a lineup entry, so the model is delisted; the flagship stays.
  const a = runWith({ ...today(), [LINEUP]: introLinks(withoutHydrogen(fixture("models.md")), "gemini-4-hydrogen", "Gemini 4 Hydrogen") }, previous);
  assert.deepEqual([a.error, a.lineup.flagshipId, a.lineup.entries.map((m) => m.id), heldEntries(a.lineup)], [null, "gemini-4-carbon", TODAY_IDS.slice(0, 2), []]);
  // (b) A new model takes its place in the list while the introduction lags.
  const replaced = introLinks(fixture("models.md").replaceAll("gemini-4-hydrogen", "gemini-9-xenon").replaceAll("Gemini 4 Hydrogen", "Gemini 9 Xenon"), "gemini-4-hydrogen", "Gemini 4 Hydrogen");
  const b = runWith({ ...today(), [LINEUP]: replaced, [page("gemini-9-xenon")]: fixture("gemini-9-xenon.md") }, previous);
  assert.equal(b.error, null);
  assert.equal(b.lineup.flagshipId, "gemini-4-carbon");
  assert.deepEqual([b.lineup.entries.map((m) => m.id), heldEntries(b.lineup)], [["gemini-4-carbon", "gemini-4-neon", "gemini-9-xenon"], []]);
  // (c) A new model is listed first while the introduction still links a delisted one.
  const c = runWith(xenonDocs({ [LINEUP]: introLinks(withoutHydrogen(fixture("models-invented.md")), "gemini-4-hydrogen", "Gemini 4 Hydrogen") }), previous);
  assert.deepEqual([c.error, c.lineup.flagshipId, c.lineup.entries[0].id], [null, "gemini-9-xenon", "gemini-9-xenon"]);
  // A link to a model the page files readably is not a watch entry at all.
  assert.deepEqual(discover({ ...today(), [LINEUP]: introLinks(fixture("models.md"), "gemini-4-neon", "Gemini 4 Neon") }).watch, []);
});

test("the lineup's Deprecated annotation and a deprecations row for the same ID remove a published model (review B3)", () => {
  const previous = previousOf(todayLineup());
  const annotated = change(fixture("models.md"), "[Gemini 4 Hydrogen](/docs/models/gemini-4-hydrogen)\n", "[Gemini 4 Hydrogen](/docs/models/gemini-4-hydrogen) (Deprecated)\n");
  const hydrogenRow = "  * \x60gemini-4-hydrogen\x60\n  * November 12, 2026\n  * No shutdown date announced";
  const dated = change(fixture("deprecations.md"), hydrogenRow, "  * \x60gemini-4-hydrogen\x60\n  * November 12, 2026\n  * June 1, 2027");
  const docs = { ...today(), [LINEUP]: annotated, [DEPRECATIONS]: dated };
  const model = discover(docs).models.find((m) => m.id === "gemini-4-hydrogen")!;
  assert.deepEqual(adapter.confirmationDocuments(model), [model.url, DEPRECATIONS]);
  assert.deepEqual(adapter.confirm(context(model, docs)).lifecycle, "deprecated");
  const run = runWith(docs, previous);
  assert.deepEqual([run.error, run.lineup.flagshipId, run.lineup.entries.map((m) => m.id), heldEntries(run.lineup)], [null, "gemini-4-carbon", TODAY_IDS.slice(0, 2), []]);
  assert.deepEqual(run.lineup.excluded.find((e) => e.id === "gemini-4-hydrogen")!.reason, "Provider marks it deprecated");
  // A row that announces no shutdown date does not agree: held and shown (review 6 B4).
  assert.equal(adapter.confirm(context(model, { ...docs, [DEPRECATIONS]: fixture("deprecations.md") })).lifecycle, "ga");
  // Either document alone states nothing: without the deprecations row the model is held and shown.
  const unlisted = { ...docs, [DEPRECATIONS]: fixture("deprecations.md").replaceAll("\x60gemini-4-hydrogen\x60", "\x60gemini-4-hydrogen-old\x60") };
  assert.equal(adapter.confirm(context(model, unlisted)).lifecycle, "ga");
  const held = runWith(unlisted, previous);
  assert.deepEqual([held.lineup.entries.map((m) => m.id), heldEntries(held.lineup).map((e) => [e.id, e.shown])], [TODAY_IDS, [["gemini-4-hydrogen", true]]]);
  // A deprecations row alone (no annotation) leaves today's lineup as it is.
  assert.equal(adapter.confirm(context(discover(today()).models[2], today())).lifecycle, "ga");
});

test("status wording, round 6: missed forms hold; feature-qualified and launch sentences do not (review B4, C)", () => {
  const carbon = fixture("gemini-4-carbon.md"), intro = "## Documentation  {% id=\"documentation\" %}";
  const withProse = (text: string) => ({ ...today(), [page("gemini-4-carbon")]: change(carbon, intro, text + "\n\n" + intro) });
  for (const text of ["The Gemini 4 Carbon model is in public preview.", "\x60gemini-4-neon\x60 and \x60gemini-4-carbon\x60 are deprecated.", "Access to Gemini 4 Carbon is by application."]) {
    const lineup = lineupOf(withProse(text));
    assert.deepEqual([lineup.excluded[0]?.id, lineup.excluded[0]?.held], ["gemini-4-carbon", true], text);
  }
  for (const text of ["Gemini 4 Carbon is available in preview on the Live API.", "Gemini 4 Carbon is limited to enterprise customers for provisioned throughput.", "Gemini 4 Carbon is available to developers through the Gemini API and Vertex AI.", "\x60gemini-4-argon\x60 and \x60gemini-4-live\x60 are deprecated."]) {
    const lineup = lineupOf(withProse(text));
    assert.deepEqual([lineup.flagshipId, heldEntries(lineup)], ["gemini-4-carbon", []], text);
  }
  // The same ID list in the lineup's family callout holds the named model only.
  const listed = discover({ ...today(), [LINEUP]: change(fixture("models.md"), "  \x60gemini-4-argon\x60 is [deprecated]", "  \x60gemini-4-hydrogen\x60 and \x60gemini-4-argon\x60 are [deprecated]") });
  assert.deepEqual(listed.models.slice(0, 3).map((m) => typeof m.undecided), ["undefined", "undefined", "string"]);
});

// ---- Round 7: models filed below the current section stay published --------

/** The card block of one model in a lineup document. */
const cardOf = (body: string, title: string) => { const at = body.indexOf(`title="${title}"`), start = body.lastIndexOf("  {% card ", at); return body.slice(start, body.indexOf("{% /card %}\n", at) + 12); };
const FAMILY = '## Gemini 4  {% id="gemini-4" %}\n';
const sectionAbove = (body: string, heading: string, cards: string) => change(body, FAMILY, `${heading}\n\n{% card-grid columns="3" %}\n${cards}\n{% /card-grid %}\n\n${FAMILY}`);

test("a section above the family that repeats or adds models never drops or demotes the stored lineup (review 6 A1)", () => {
  const previous = previousOf(todayLineup()), lineup = fixture("models.md");
  // (1) A highlight section repeating a published lower model: Neon was already in the lineup and
  // Carbon is still listed, so the run fails and the stored lineup is kept.
  const featured = sectionAbove(lineup, '## Featured models  {% id="featured" %}', cardOf(lineup, "Gemini 4 Neon"));
  const result = discover({ ...today(), [LINEUP]: featured });
  // Neon is the current section's entry; the family below still files Carbon and Hydrogen.
  assert.deepEqual([result.models.map((m) => m.id), result.alsoListed?.map((m) => m.id).slice(0, 2)], [["gemini-4-neon"], ["gemini-4-carbon", "gemini-4-hydrogen"]]);
  assert.equal(result.alsoListed?.[0].url, page("gemini-4-carbon"));
  const one = runWith({ ...today(), [LINEUP]: featured }, previous);
  assert.match(one.error ?? "", /Flagship would change to gemini-4-neon, which was already in the lineup/);
  // (2) A new lower-tier model highlighted above and also listed fourth in the family: it is published,
  // and it becomes the flagship because it is a newly listed model the provider puts first on the page.
  // Every stored model stays, below it in stored order.
  const boronCard = cardOf(lineup, "Gemini 4 Neon").replaceAll("gemini-4-neon", "gemini-4-boron").replaceAll("Gemini 4 Neon", "Gemini 4 Boron");
  const hydrogenCard = cardOf(lineup, "Gemini 4 Hydrogen");
  const added = sectionAbove(change(lineup, hydrogenCard, hydrogenCard + "\n" + boronCard), '## Featured models  {% id="featured" %}', boronCard);
  const two = runWith({ ...today(), [LINEUP]: added, [page("gemini-4-boron")]: inventedPage("gemini-4-boron", "Gemini 4 Boron") }, previous);
  assert.deepEqual([two.error, two.lineup.flagshipId, two.lineup.entries.map((m) => m.id)], [null, "gemini-4-boron", ["gemini-4-boron", ...TODAY_IDS]]);
  // (3) One section per model: the first is the current section, and the others stay.
  const split = change(change(lineup, cardOf(lineup, "Gemini 4 Neon"), '{% /card-grid %}\n\n## Gemini 4 Neon  {% id="neon" %}\n\n{% card-grid columns="3" %}\n' + cardOf(lineup, "Gemini 4 Neon")),
    hydrogenCard, '{% /card-grid %}\n\n## Gemini 4 Hydrogen  {% id="hydrogen" %}\n\n{% card-grid columns="3" %}\n' + hydrogenCard);
  const three = runWith({ ...today(), [LINEUP]: split }, previous);
  assert.deepEqual([three.error, three.lineup.flagshipId, three.lineup.entries.map((m) => m.id)], [null, "gemini-4-carbon", TODAY_IDS]);
});

test("a new generation on top with one generally available model becomes the flagship; today's models stay below it", () => {
  const previous = previousOf(todayLineup());
  const xenon = cardOf(fixture("models-invented.md"), "Gemini 9 Xenon");
  const launch = sectionAbove(fixture("models.md"), '## Gemini 9  {% id="gemini-9" %}', xenon);
  const docs = { ...today(), [LINEUP]: launch, [page("gemini-9-xenon")]: fixture("gemini-9-xenon.md") };
  const run = runWith(docs, previous);
  assert.deepEqual([run.error, run.lineup.flagshipId, run.lineup.entries.map((m) => m.id), heldEntries(run.lineup)], [null, "gemini-9-xenon", ["gemini-9-xenon", ...TODAY_IDS], []]);
  // A first run has nothing stored, so only the new generation is published.
  assert.deepEqual(runWith(docs).lineup.entries.map((m) => m.id), ["gemini-9-xenon"]);
});

// ---- Round 8: what the page states about a model filed below the current section --------

test("a model still filed below a newer family and marked deprecated there is removed or held, never quietly published (review 7 A1)", () => {
  const previous = previousOf(todayLineup());
  const xenon = cardOf(fixture("models-invented.md"), "Gemini 9 Xenon");
  const launched = (body: string) => sectionAbove(body, '## Gemini 9  {% id="gemini-9" %}', xenon);
  const deprecatedRow = (body: string) => change(body, "[Gemini 4 Hydrogen](/docs/models/gemini-4-hydrogen)\n", "[Gemini 4 Hydrogen](/docs/models/gemini-4-hydrogen) (Deprecated)\n");
  const shutDown = (body: string) => change(withoutHydrogen(body), "  * Endpoint\n\n  ---\n\n  * [Gemini Robotics ER 1.6]",
    "  * Endpoint\n\n  ---\n\n  * [Gemini 4 Hydrogen](/docs/models/gemini-4-hydrogen) (Shut down)\n  * Fast everyday model.\n  * \x60gemini-4-hydrogen\x60\n\n  ---\n\n  * [Gemini Robotics ER 1.6]");
  const hydrogenRow = "  * \x60gemini-4-hydrogen\x60\n  * November 12, 2026\n  * No shutdown date announced";
  const dated = change(fixture("deprecations.md"), hydrogenRow, "  * \x60gemini-4-hydrogen\x60\n  * November 12, 2026\n  * June 1, 2027");
  const run = (lineup: string, deprecations = fixture("deprecations.md")) => runWith({ ...today(), [LINEUP]: lineup, [DEPRECATIONS]: deprecations, [page("gemini-9-xenon")]: fixture("gemini-9-xenon.md") }, previous);
  const hydrogen = (r: ReturnType<typeof run>) => r.lineup.excluded.find((e) => e.id === "gemini-4-hydrogen");
  // The section below the new family states it: alsoListed carries the reviewed value.
  const filed = discover({ ...today(), [LINEUP]: launched(deprecatedRow(fixture("models.md"))) }).alsoListed?.find((m) => m.id === "gemini-4-hydrogen");
  assert.deepEqual(filed, { id: "gemini-4-hydrogen", url: page("gemini-4-hydrogen"), lifecycle: "deprecated" });
  assert.deepEqual(adapter.confirmationDocuments({ ...discover(today()).models[2], lifecycle: "deprecated" }), [page("gemini-4-hydrogen"), DEPRECATIONS]);
  // (a) With a dated deprecations row for its ID, the two documents agree: removed as stated.
  const a = run(launched(deprecatedRow(fixture("models.md"))), dated);
  assert.deepEqual([a.error, a.lineup.flagshipId, a.lineup.entries.map((m) => m.id)], [null, "gemini-9-xenon", ["gemini-9-xenon", "gemini-4-carbon", "gemini-4-neon"]]);
  assert.deepEqual([hydrogen(a)?.held, hydrogen(a)?.reason], [false, "Provider marks it deprecated"]);
  // (b) Without one (today's row announces no shutdown date), it stays shown and is held, naming the lineup document.
  const b = run(launched(deprecatedRow(fixture("models.md"))));
  assert.deepEqual([b.error, b.lineup.entries.map((m) => m.id)], [null, ["gemini-9-xenon", ...TODAY_IDS]]);
  assert.deepEqual([hydrogen(b)?.held, hydrogen(b)?.shown], [true, true]);
  assert.match(hydrogen(b)?.reason ?? "", /lineup document/);
  // (c) Moved to the previous-models group as "(Shut down)": removed with a dated row, held without one.
  const c1 = run(launched(shutDown(fixture("models.md"))), dated), c2 = run(launched(shutDown(fixture("models.md"))));
  assert.deepEqual([c1.error, c1.lineup.entries.map((m) => m.id), hydrogen(c1)?.held], [null, ["gemini-9-xenon", "gemini-4-carbon", "gemini-4-neon"], false]);
  assert.deepEqual([c2.error, hydrogen(c2)?.held, hydrogen(c2)?.shown], [null, true, true]);
  // (d) Control, without the new family: the annotation and the dated row remove it the same way.
  const d = runWith({ ...today(), [LINEUP]: deprecatedRow(fixture("models.md")), [DEPRECATIONS]: dated }, previous);
  assert.deepEqual([d.error, d.lineup.flagshipId, d.lineup.entries.map((m) => m.id), hydrogen(d)?.held], [null, "gemini-4-carbon", TODAY_IDS.slice(0, 2), false]);
  // Today's documents: nothing below the current family is stated about a published model.
  assert.deepEqual(heldEntries(runWith(today(), previous).lineup), []);
});

// ---- Round 9: everything the page says about a model filed below the current section --------

test("an older-section model marked in any way the site has not reviewed is held, and the previous-models group states deprecated (review 8 A1)", () => {
  const previous = previousOf(todayLineup());
  const xenon = cardOf(fixture("models-invented.md"), "Gemini 9 Xenon");
  const launched = (body: string) => sectionAbove(body, '## Gemini 9  {% id="gemini-9" %}', xenon);
  const toPrevious = (body: string) => change(withoutHydrogen(body), "  * Endpoint\n\n  ---\n\n  * [Gemini Robotics ER 1.6]",
    "  * Endpoint\n\n  ---\n\n  * [Gemini 4 Hydrogen](/docs/models/gemini-4-hydrogen)\n  * Fast everyday model.\n  * \x60gemini-4-hydrogen\x60\n\n  ---\n\n  * [Gemini Robotics ER 1.6]");
  const annotated = (note: string) => (body: string) => change(body, "[Gemini 4 Hydrogen](/docs/models/gemini-4-hydrogen)\n", `[Gemini 4 Hydrogen](/docs/models/gemini-4-hydrogen) (${note})\n`);
  const badged = (badge: string) => (body: string) => change(body, 'title="Gemini 4 Hydrogen" variant="model-card"', `badge="${badge}" title="Gemini 4 Hydrogen" variant="model-card"`);
  const hydrogenRow = "  * \x60gemini-4-hydrogen\x60\n  * November 12, 2026\n  * No shutdown date announced";
  const dated = change(fixture("deprecations.md"), hydrogenRow, "  * \x60gemini-4-hydrogen\x60\n  * November 12, 2026\n  * June 1, 2027");
  const cases: [string, (body: string) => string][] = [
    ["moved to the previous-models group with no label", toPrevious],
    ["family callout naming it", (body) => change(body, "  \x60gemini-4-argon\x60 is [deprecated]", "  \x60gemini-4-hydrogen\x60 is deprecated. \x60gemini-4-argon\x60 is [deprecated]")],
    ["annotation with a date", annotated("Deprecated; shuts down June 1, 2027")],
    ["lower-case annotation", annotated("deprecated")],
    ["Retired annotation", annotated("Retired")],
    ["Legacy badge", badged("Legacy")],
    ["Shut down badge", badged("Shut down")],
  ];
  for (const [what, edit] of cases) for (const [layout, body] of [["below a new family", launched(edit(fixture("models.md")))], ...(what.startsWith("moved") ? [["without a new family", edit(fixture("models.md"))]] : [])] as const) {
    const run = runWith({ ...today(), [LINEUP]: body, [DEPRECATIONS]: dated, [page("gemini-9-xenon")]: fixture("gemini-9-xenon.md") }, previous);
    const entry = run.lineup.excluded.find((e) => e.id === "gemini-4-hydrogen"), shown = run.lineup.entries.some((m) => m.id === "gemini-4-hydrogen");
    const label = `${what}, ${layout}`;
    assert.equal(run.error, null, label);
    assert.ok(entry, `${label}: recorded`);
    assert.ok(entry.held ? shown && entry.shown : !shown && entry.reason === "Provider marks it deprecated", `${label}: ${entry.held} ${entry.reason}`);
  }
  // The unlabelled move to the previous-models group is a stated removal when the dated row agrees.
  const moved = runWith({ ...today(), [LINEUP]: toPrevious(fixture("models.md")), [DEPRECATIONS]: dated }, previous);
  assert.deepEqual([moved.lineup.entries.map((m) => m.id), moved.lineup.excluded.find((e) => e.id === "gemini-4-hydrogen")?.held], [TODAY_IDS.slice(0, 2), false]);
  // Today's documents: the six models of the previous-models group are filed as deprecated and change nothing.
  const filed = discover(today()).alsoListed ?? [];
  const lineup = fixture("models.md"), groupStart = lineup.indexOf("## Previous models"), previousGroup = lineup.slice(groupStart, lineup.indexOf("\n## ", groupStart + 1));
  const inGroup = filed.filter((m) => previousGroup.includes("\x60" + m.id + "\x60"));
  assert.equal(inGroup.length, 6);
  // Only the lifecycle words in some of their names are noted; neither the group heading nor its callout is.
  assert.ok(inGroup.every((m) => m.lifecycle === "deprecated" && (m.undecided ?? "").split("; ").every((note) => !note || / in the name or code$/.test(note))));
  const stored = runWith(today(), previous);
  assert.deepEqual([stored.error, stored.lineup.entries.map((m) => m.id), heldEntries(stored.lineup)], [null, TODAY_IDS, []]);
});
