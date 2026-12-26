import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { assertUsableLineup, buildLineup, confirmModels, heldEntries, type PreviousLineup } from "@/lib/lineup/rules";
import { enrichFields, fieldDisplay } from "@/lib/lineup/merge";
import { geminiAdapter as adapter } from "@/lib/lineup/providers/gemini";
import { dropFences, taggedForm } from "@/lib/lineup/providers/rendered-markdown";
import { FIELD_NAMES, type DiscoveredModel, type DiscoveryResult, type FieldName, type FieldValues, type ProfileFields } from "@/lib/lineup/types";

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
  pricing: { input: 4, output: 20, cachedInput: 0.2, changes: [], note: "Standard paid API rates; output includes thinking tokens. Caching, batch, service tiers and grounding have separate rates. Every processed token is billed, including internal tool system instructions and function declarations when grounding. Google Search grounding is billed per individual search query." },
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
    "gemini-4-neon": { ...CARBON_VALUES, reasoning: { levels: ["low", "medium", "high", "xhigh"], mode: null, default: null }, pricing: { ...CARBON_VALUES.pricing, input: 3, output: 15, cachedInput: 0.15 }, availability: { status: "active", releasedOn: "2026-11-18", retiresOn: null } },
    "gemini-4-hydrogen": { ...CARBON_VALUES, reasoning: { levels: ["low", "medium", "high", "xhigh"], mode: null, default: null }, pricing: { ...CARBON_VALUES.pricing, input: 1.5, output: 7.5, cachedInput: 0.075 }, access: "Free and paid API tiers", availability: { status: "active", releasedOn: "2026-11-12", retiresOn: null } },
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
  // The page gives one cached price and no date for it, so it is today's: the price from December carries none.
  assert.deepEqual([scheduled.fields.pricing?.value?.input, scheduled.fields.pricing?.value?.cachedInput, scheduled.fields.pricing?.value?.changes], [2, 0.2, [{ effectiveAt: "2026-12-01", input: 4, output: 20 }]]);
  // A page for another model, or under another name, is not read at all.
  const other = enrich(model, { ...today(), [model.url]: change(carbon, "  * `gemini-4-carbon`\n", "  * `gemini-4-other`\n") });
  assert.match(other.identityError ?? "", /Model page is for "`gemini-4-other`"/);
  assert.match(enrich(model, { ...today(), [model.url]: change(carbon, "# Gemini 4 Carbon\n", "# Gemini 4 Carbon Preview\n") }).identityError ?? "", /titled "Gemini 4 Carbon Preview"/);
});

test("the adapter names no model and fetches only the official docs it reads", () => {
  const source = readFileSync("src/lib/lineup/providers/gemini.ts", "utf8") + readFileSync("src/lib/lineup/providers/rendered-markdown.ts", "utf8");
  const listed = [...discover(today()).models, ...discover(renderedDocs()).models, ...discover(decemberDocs()).models];
  assert.ok(listed.length >= 6);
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
  // Neon is the current section's entry; the family below still links Carbon, Neon and Hydrogen
  // (Neon there too: the rule ignores current-section models by ID).
  assert.deepEqual([result.models.map((m) => m.id), result.alsoListed?.map((m) => m.id).slice(0, 3)], [["gemini-4-neon"], TODAY_IDS]);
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

test("models that leave the current section but are still linked further down stay shown and are held (review 9)", () => {
  const previous = previousOf(todayLineup()), lineup = fixture("models.md");
  const head = lineup.slice(0, lineup.indexOf(FAMILY)), tail = lineup.slice(lineup.indexOf('## Gemini 3  {% id="gemini-3" %}'));
  const top = `## Gemini 9  {% id="gemini-9" %}\n\n{% card-grid columns="3" %}\n${cardOf(fixture("models-invented.md"), "Gemini 9 Xenon")}\n{% /card-grid %}\n\n`;
  const named = [["gemini-4-carbon", "Gemini 4 Carbon"], ["gemini-4-neon", "Gemini 4 Neon"], ["gemini-4-hydrogen", "Gemini 4 Hydrogen"]];
  const rows = (note = "") => named.map(([id, name]) => `  * [${name}](/docs/models/${id})${note}\n  * \x60${id}\x60\n\n  ---\n\n`).join("");
  const layouts: Record<string, string> = {
    "today's family layout": lineup.slice(lineup.indexOf(FAMILY), lineup.indexOf('## Gemini 3  {% id="gemini-3" %}')),
    "its own plain table": `${FAMILY}\n{% table %}\n${rows()}{% /table %}\n\n`,
    "a second table under All models": `${FAMILY}\nThe fourth generation.\n\n## All Gemini 4 models  {% id="all" %}\n\n{% table %}\n  * Tier\n  * Notes\n\n  ---\n\n  * Fast\n  * Low latency\n{% /table %}\n\n{% table %}\n${rows()}{% /table %}\n\n`,
    "cards without a model code": `${FAMILY}\n{% card-grid %}\n${named.map(([id, name]) => `  {% card title="${name}" href="/docs/models/${id}" variant="model" /%}\n`).join("")}{% /card-grid %}\n\n`,
    "cards under Previous models": `## Previous models  {% id="previous" %}\n\n${named.map(([id, name]) => `  {% card title="${name}" href="https://aistudio.google.com/docs/models/${id}.md#overview" /%}\n`).join("")}\n`,
    "rows whose annotation links Deprecated": `${FAMILY}\n{% table %}\n${rows(" ([Deprecated](/docs/deprecations))")}{% /table %}\n\n`,
  };
  const docsFor = (older: string, extra: Record<string, string> = {}) => ({ ...today(), [LINEUP]: head + top + older + tail, [page("gemini-9-xenon")]: fixture("gemini-9-xenon.md"), ...extra });
  for (const [layout, older] of Object.entries(layouts)) {
    const run = runWith(docsFor(older), previous);
    // The new generation's model is the flagship; each of today's three is found by its page link,
    // stays shown below it and is held for a person: none is dropped, none passes without a held entry.
    assert.deepEqual([run.error, run.lineup.flagshipId, run.lineup.entries.map((m) => m.id)], [null, "gemini-9-xenon", ["gemini-9-xenon", ...TODAY_IDS]], layout);
    assert.deepEqual(heldEntries(run.lineup).map((e) => [e.id, e.shown, /left the current lineup section/.test(e.reason)]), TODAY_IDS.map((id) => [id, true, true]), layout);
  }
  // Its own page decides: "Deprecated:" for its ID removes it as stated; a page that cannot be read keeps it held.
  const deprecatedPage = change(fixture("gemini-4-hydrogen.md"), "Stable: \x60gemini-4-hydrogen\x60", "Deprecated: \x60gemini-4-hydrogen\x60");
  const removed = runWith(docsFor(layouts["its own plain table"], { [page("gemini-4-hydrogen")]: deprecatedPage }), previous);
  assert.deepEqual([removed.error, removed.lineup.entries.map((m) => m.id)], [null, ["gemini-9-xenon", "gemini-4-carbon", "gemini-4-neon"]]);
  assert.deepEqual(removed.lineup.excluded.filter((e) => e.id === "gemini-4-hydrogen").map((e) => [e.held, e.reason]), [[false, "Provider marks it deprecated"]]);
  const unreadable = docsFor(layouts["its own plain table"]);
  delete unreadable[page("gemini-4-hydrogen")];
  const kept = runWith(unreadable, previous);
  assert.deepEqual([kept.error, kept.lineup.entries.map((m) => m.id), heldEntries(kept.lineup).find((e) => e.id === "gemini-4-hydrogen")?.shown], [null, ["gemini-9-xenon", ...TODAY_IDS], true]);
  // The links are page URLs in the form a model's URL has; nothing else is read about them.
  const filed = discover(docsFor(layouts["cards under Previous models"])).alsoListed ?? [];
  assert.deepEqual(filed.filter((m) => named.some(([id]) => id === m.id)), named.map(([id]) => ({ id, url: page(id) })));
  // A first run has nothing stored, so only the new generation is published.
  assert.deepEqual(runWith(docsFor(layouts["today's family layout"])).lineup.entries.map((m) => m.id), ["gemini-9-xenon"]);
  // Today's documents with today's lineup stored: all three are in the current section, nothing is held.
  const stored = runWith(today(), previous);
  assert.deepEqual([stored.error, stored.lineup.entries.map((m) => m.id), heldEntries(stored.lineup)], [null, TODAY_IDS, []]);
});

// ---- Round 11: text under a final level-1 heading; a current card reusing a published page --------

test("links under a final level-1 heading are scanned: models there are held, and a featured lower model cannot take over (review 10 B1)", () => {
  const previous = previousOf(todayLineup()), lineup = fixture("models.md");
  const xenon = cardOf(fixture("models-invented.md"), "Gemini 9 Xenon");
  // (1) A new family on top, and Hydrogen's row moved under a last "# Previous models" heading.
  const finalHeading = sectionAbove(withoutHydrogen(lineup), '## Gemini 9  {% id="gemini-9" %}', xenon)
    + "\n# Previous models\n\n{% table %}\n  * [Gemini 4 Hydrogen](/docs/models/gemini-4-hydrogen)\n  * \x60gemini-4-hydrogen\x60\n{% /table %}\n";
  const one = runWith({ ...today(), [LINEUP]: finalHeading, [page("gemini-9-xenon")]: fixture("gemini-9-xenon.md") }, previous);
  assert.deepEqual([one.error, one.lineup.flagshipId, one.lineup.entries.map((m) => m.id)], [null, "gemini-9-xenon", ["gemini-9-xenon", ...TODAY_IDS]]);
  assert.deepEqual(heldEntries(one.lineup).find((e) => e.id === "gemini-4-hydrogen")?.shown, true);
  // (2) A "Featured" section holding only Hydrogen, and everything else under a final "# All models"
  // with level-3 groups: Carbon and Neon are still on the page, so Hydrogen cannot take over.
  const head = lineup.slice(0, lineup.indexOf(FAMILY)), rest = lineup.slice(lineup.indexOf(FAMILY)).replace(/^## /gm, "### ");
  const featured = head + '## Featured models  {% id="featured" %}\n\n{% card-grid columns="3" %}\n' + cardOf(lineup, "Gemini 4 Hydrogen") + "\n{% /card-grid %}\n\n# All models\n\n" + rest;
  const two = runWith({ ...today(), [LINEUP]: featured }, previous);
  assert.match(two.error ?? "", /Flagship would change to gemini-4-hydrogen, which was already in the lineup/);
});

test("a current card that shows a new code but links a published model's page does not drop that model (review 10 B2)", () => {
  const previous = previousOf(todayLineup()), lineup = fixture("models.md");
  const hydrogenRow = "  * [Gemini 4 Hydrogen](/docs/models/gemini-4-hydrogen)\n  * \x60gemini-4-hydrogen\x60\n\n  ---\n\n";
  const renamed = change(change(change(lineup, "**gemini-4-hydrogen**", "**gemini-4-hydrogen-002**"), hydrogenRow, ""),
    "  * Endpoint\n\n  ---\n\n  * [Gemini Robotics ER 1.6]", "  * Endpoint\n\n  ---\n\n" + hydrogenRow + "  * [Gemini Robotics ER 1.6]");
  const result = discover({ ...today(), [LINEUP]: renamed });
  assert.deepEqual([result.models[2].id, result.models[2].url], ["gemini-4-hydrogen-002", page("gemini-4-hydrogen")]);
  assert.ok(result.alsoListed?.some((m) => m.url === page("gemini-4-hydrogen")));
  const run = runWith({ ...today(), [LINEUP]: renamed }, previous);
  assert.deepEqual([run.error, run.lineup.flagshipId, run.lineup.entries.map((m) => m.id)], [null, "gemini-4-carbon", TODAY_IDS]);
  // The published ID stays shown and held; the new code is a new entry whose page (still naming the old ID) holds it.
  assert.deepEqual(heldEntries(run.lineup).map((e) => [e.id, e.shown ?? false]).sort(), [["gemini-4-hydrogen", true], ["gemini-4-hydrogen-002", false]]);
});

// ---- The rendered form of the docs ----------------------------------------------
// Since 2026-12-15 the same pages arrive rendered: HTML tables, "> **Note:**"
// quotes, cards as paragraphs, pricing tiers as a title line above a table.
// Fixtures in rendered/: the official pages captured 2026-12-17 (complete bodies).

const rendered = (name: string) => fixture(`rendered/${name}`);
function renderedDocs(): Record<string, string> {
  return { [LINEUP]: rendered("models.md"), [PRICING]: rendered("pricing.md"), [DEPRECATIONS]: rendered("deprecations.md"),
    [page("gemini-4-carbon")]: rendered("gemini-4-carbon.md"), [page("gemini-4-neon")]: rendered("gemini-4-neon.md"), [page("gemini-4-hydrogen")]: rendered("gemini-4-hydrogen.md") };
}
const SPEC_HEADING = "## gemini-4-carbon {#gemini-4-carbon}", STANDARD = "\nStandard\n\n<table>";

test("rendered docs: the same lineup, and every field value the tagged pages gave", () => {
  const docs = renderedDocs(), result = discover(docs), lineup = build(result, docs);
  assert.deepEqual(result.watch, []);
  assert.deepEqual([lineup.entries.map((m) => m.id), lineup.flagshipId, heldEntries(lineup)], [TODAY_IDS, "gemini-4-carbon", []]);
  assert.doesNotThrow(() => assertUsableLineup(lineup));
  // The realtime models, two of them new since the tagged capture, are stated out by their own entries.
  assert.deepEqual(lineup.excluded.map((e) => [e.id, e.reason, e.held]), ["gemini-live-1", "gemini-live-duplex-1", "gemini-4-live-translate", "gemini-4-live"].map((id) => [id, "Not a general text model", false]));
  const before = today(), was = lineupOf(before);
  assert.deepEqual(lineup.entries.map((m) => [m.id, m.name, m.url, m.tagline]), was.entries.map((m) => [m.id, m.name, m.url, m.tagline]));
  for (const model of lineup.entries) {
    const now = enrich(model, docs), then = enrich(was.entries.find((m) => m.id === model.id)!, before);
    assert.deepEqual(now.errors, [], model.id);
    onlyFails(now, {});
    for (const name of FIELD_NAMES) assert.deepEqual(now.fields[name]?.value, then.fields[name]?.value, `${model.id} ${name}`);
  }
  assert.deepEqual(Object.fromEntries(FIELD_NAMES.map((name) => [name, enrich(lineup.entries[0], docs).fields[name]?.value])), CARBON_VALUES);
});

// A fourth model joined the lineup on 2026-12-18. Its page words the output limit its own way.
// Fixtures in 2026-12-24/: the official pages of that day (complete bodies).
const december = (name: string) => fixture(`2026-12-24/${name}`);
function decemberDocs(): Record<string, string> {
  return { [LINEUP]: december("models.md"), [PRICING]: december("pricing.md"), [DEPRECATIONS]: december("deprecations.md"),
    ...Object.fromEntries(["gemini-4-carbon", "gemini-4-neon", "gemini-helium", "gemini-4-hydrogen"].map((id) => [page(id), december(`${id}.md`)])) };
}

test("a default output limit per request with a longer shared one is read in both reviewed wordings", () => {
  const docs = decemberDocs(), lineup = lineupOf(docs);
  assert.deepEqual([lineup.entries.map((m) => m.id), lineup.flagshipId, heldEntries(lineup)], [["gemini-4-carbon", "gemini-4-neon", "gemini-helium", "gemini-4-hydrogen"], "gemini-4-carbon", []]);
  for (const model of lineup.entries) {
    const result = enrich(model, docs);
    assert.deepEqual(result.errors, [], model.id);
    onlyFails(result, {});
    assert.deepEqual(result.fields.output?.value, { tokens: 65_536, extended: 1_048_576 }, model.id);
  }
  // The page writes each card's model code as code now. The card is still read, so its description is not lost;
  // the last model has no card there, only a row in the family's table.
  assert.deepEqual(lineup.entries.map((m) => m.tagline?.split(" ").slice(0, 3).join(" ") ?? null), ["Our strongest reasoning", "Frontier-level intelligence with", "Best-in-class intelligence with", null]);
  const helium = lineup.entries[2], body = docs[helium.url], stated = "65,536 (default per request) / up to 1,048,576 (shared across the unified 1M-token context window)";
  assert.deepEqual(enrich(helium, docs).fields.context?.value, { tokens: 1_048_576, kind: "shared" });
  const price = enrich(helium, docs).fields.pricing?.value;
  assert.deepEqual([price?.input, price?.output, price?.cachedInput, price?.changes], [1.5, 7.5, 0.075, []]);
  assert.deepEqual(enrich(helium, docs).fields.reasoning?.value?.levels, ["minimal", "low", "medium", "high", "xhigh"]);
  // Only the whole reviewed sentence passes: a condition added to it, or a limit left out, is not guessed at.
  for (const said of [stated + " on the paid tier", stated.replace("default per request", "default"), stated.replace("shared across", "outside"), "up to 1,048,576 (shared across the unified 1M-token context window)"])
    onlyFails(enrich(helium, { ...docs, [helium.url]: change(body, stated, said) }), { output: /Unrecognized output limit/ });
});

test("a cached price is read with its own schedule, and left out where it is unclear or the two pages differ", () => {
  const docs = decemberDocs(), model = flagship(docs), CACHED = "$0.20   \nImplicit caching only (explicit caching is not supported).";
  type Cells = Record<string, string>;
  /** The price read when these cells of the Standard table say something else, on the model's page and on the shared one. */
  const read = (own: Cells, shared = own, previous: ProfileFields = {}, now = t1) => {
    const edit = (body: string, scope: string, cells: Cells) => Object.entries(cells).reduce((text, [from, to]) => changeAfter(text, scope, from, to), body);
    const result = enrich(model, { ...docs, [model.url]: edit(docs[model.url], "\nStandard\n", own), [PRICING]: edit(docs[PRICING], "## Gemini Carbon {#gemini-4-carbon}", shared) }, previous, now);
    onlyFails(result, {});
    const price = structuredClone(result.fields.pricing!.value!) as Partial<FieldValues["pricing"]>;
    delete price.note;
    return price;
  };
  const flat = { input: 4, output: 20, changes: [] };
  assert.deepEqual(read({}), { ...flat, cachedInput: 0.2 });
  // The price of storing, and a discount that gives the stated amount, stand beside the price of reading.
  for (const cell of ["$0.20", "$0.20   \n$4.50 / 1,000,000 tokens per hour (storage price)", CACHED.replace("only (", "only (95% discount; ")]) assert.deepEqual(read({ [CACHED]: cell }), { ...flat, cachedInput: 0.2 }, cell);

  const dated = (now: string, then: string, start = "January 1, 2027", end = "December 31, 2026") => `$${now} through ${end}.   \n$${then} starting ${start}.`;
  const change = { effectiveAt: "2027-01-01", input: 4, output: 20 }, raised = { "$4.00": dated("2.00", "4.00"), "$20.00": dated("10.00", "20.00") };
  const storage = `   \n${dated("0.50 / 1,000,000 tokens per hour (storage price)", "1.00 / 1,000,000 tokens per hour (storage price)")}`;
  assert.deepEqual(read({ ...raised, [CACHED]: dated("0.10", "0.20") + storage }), { input: 2, output: 10, cachedInput: 0.1, changes: [{ ...change, cachedInput: 0.2 }] });
  // One cached price without a date is today's. The page does not say that it holds for the later input price.
  assert.deepEqual(read(raised), { input: 2, output: 10, cachedInput: 0.2, changes: [change] });
  // A cached price that changes on another day than the input price cannot be put beside either.
  assert.deepEqual(read({ ...raised, [CACHED]: dated("0.10", "0.20", "February 1, 2027", "January 31, 2027") }), { input: 2, output: 10, changes: [change] });

  for (const cell of ["Not available", "", "$4.50 / 1,000,000 tokens per hour (storage price)", "$0.20 (text / image / video)   \n$0.40 (audio)", "$0.20, prompts <= 200k tokens   \n$0.40, prompts > 200k", "From $0.20", "$0.00", "$4.50",
    "$0.20   \nImplicit caching only for prompts of up to 200K tokens.", CACHED.replace("only (", "only (90% discount; "), dated("0.10", "0.20")]) assert.deepEqual(read({ [CACHED]: cell }), flat, cell);
  // The row twice, and no such row.
  const row = `<tr>\n<td>\n\nContext caching price\n\n</td>\n<td>\n\nNot available\n\n</td>\n<td>\n\n${CACHED}\n\n</td>\n</tr>\n`;
  for (const rows of ["", row + row]) assert.deepEqual(read({ [row]: rows }), flat);
  // The pages differ, or one is silent: neither is chosen. After an earlier reading that had one, it is gone, not kept.
  const earlier = enrich(model, docs).fields;
  assert.equal(earlier.pricing?.value?.cachedInput, 0.2);
  for (const other of [CACHED.replace("$0.20", "$0.40"), "Not available"]) for (const [own, shared] of [[{ [CACHED]: other }, {}], [{}, { [CACHED]: other }]] as Cells[][]) assert.deepEqual(read(own, shared, earlier, t2), flat, other);
  assert.deepEqual(read({ ...raised, [CACHED]: dated("0.10", "0.20") }, { ...raised, [CACHED]: dated("0.10", "0.30") }), { input: 2, output: 10, changes: [change] });
});

test("rendered docs: nothing of the page structure is left untranslated, and tagged pages are not rewritten", () => {
  for (const name of ["models.md", "pricing.md", "deprecations.md", "gemini-4-carbon.md", "gemini-4-neon.md", "gemini-4-hydrogen.md"]) {
    const tagged = taggedForm(rendered(name));
    assert.deepEqual(tagged.match(/^<\/?[a-z][^\n]{0,80}$/gm), null, name);
    assert.ok(!tagged.includes("{#") && !/^>/m.test(tagged), name);
    // The tagged capture of the same page passes through: only fenced code is dropped, as before.
    assert.equal(taggedForm(fixture(name), true), dropFences(fixture(name)), name);
  }
  const carbon = taggedForm(rendered("gemini-4-carbon.md"));
  assert.equal(carbon.split('{% table variant="model" %}').length, 2);
  assert.deepEqual([...carbon.matchAll(/\{% tab title="([^"]{1,40})" %\}/g)].map((m) => m[1]), ["Standard", "Batch", "Flex", "Priority", "Contributor"]);
  assert.deepEqual([carbon.split("{% tabs %}").length, carbon.split("{% /tabs %}").length], [2, 2]);
  // Every model card and linked card of the lineup page became a card: 6 with specs, 23 linked.
  const cards = taggedForm(rendered("models.md"), true);
  assert.deepEqual([cards.split('variant="model-card" %}').length - 1, cards.split('variant="model" /%}').length - 1], [6, 23]);
});

test("rendered docs: a table that is not the plain layout stays text, and what a cell or a title holds cannot become structure", () => {
  const table = (rows: string) => `# T\n\n<table>\n${rows}</table>\n`;
  const cell = (text: string, tag = "td") => `<${tag}>\n\n${text}\n\n</${tag}>\n`, row = (...cells: string[]) => `<tr>\n${cells.join("")}</tr>\n`;
  const good = table(row(cell("Property", "th"), cell("Description", "th")) + row(cell("a"), cell("b")));
  assert.equal(taggedForm(good), '# T\n\n{% table variant="model" %}\n  * Property\n  * Description\n\n  ---\n\n  * a\n  * b\n{% /table %}\n');
  for (const [name, body] of Object.entries({
    "attribute on the table": good.replace("<table>", '<table class="x">'), "attribute on a cell": good.replace("<td>", '<td colspan="2">'), "rows of different length": table(row(cell("a"), cell("b")) + row(cell("c"))),
    "a table in a cell": table(row(cell("<table>\n<tr>\n<td>\nx\n</td>\n</tr>\n</table>"))), "a table in a table with attributes": good.replace("<table>", '<table class="x">\n<table>').replace("</table>", "</table>\n</table>"), "text between rows": table(row(cell("a")) + "Prices double.\n" + row(cell("b"))),
    "a row separator in a cell": table(row(cell("a\n\n---\n\nb"))), "a cell outside a row": table(cell("a")), "an unclosed cell": table("<tr>\n<td>\n\na\n\n</tr>\n"), "an unclosed table": good.replace("</table>", ""), "no rows": table(""),
  })) assert.ok(!taggedForm(body).includes("{% table"), name);
  // A list or a second paragraph inside a cell stays in that cell: it is indented, never a new cell.
  assert.ok(taggedForm(table(row(cell("a\n* b\n\n* c"), cell("d")))).includes("  * a\n    * b\n    \n    * c\n  * d\n"));
  // A label takes its whole value, wrapped or not, up to the blank line.
  assert.ok(taggedForm(table(row(cell("**Inputs**\nText, Image,\nAudio\n\n**Output**\nText")))).includes("  * **Inputs** Text, Image, Audio\n    \n    **Output** Text\n"));
  // Only the reviewed support words become a badge; any other text under a capability stays text.
  const capability = (text: string) => taggedForm(table(row(cell(`[**Thinking**](/docs/thinking)\n\n${text}`))));
  assert.ok(capability("supported").includes('{% badge type="supported" /%}') && capability("not-supported").includes('{% badge type="not-supported" /%}'));
  assert.ok(capability("Supported (low, high)").includes('{% badge label=Supported (low, high) type="supported" /%}'));
  for (const text of ["Sometimes", "Supported", "supported in preview", 'Supported (a" type="not-supported)', "Supported (a %} b)"]) assert.ok(!capability(text).includes("{% badge"), text);
  // Quotes and tag ends in a title or description cannot close the attribute they are written into.
  const card = taggedForm(`# T\n\nA" badge="Stable — it %} variant="model\n\n*   *Model code* **a-1**\n\n[x](/docs/models/a-1)\n`, true);
  assert.deepEqual([card.split('"').length - 1, card.split("%}").length - 1, card.includes('badge="Stable"')], [8, 3, false]);
  // A paragraph too long to be a title is not one: the card has no title and is held by discovery.
  assert.ok(taggedForm(`# T\n\n${"word ".repeat(40)}\n\n*   *Model code* **a-1**\n`, true).includes('{% card title="" variant="model-card" %}'));
});

test("rendered docs: a page the translation cannot read fails its own field, or the model's identity", () => {
  const docs = renderedDocs(), model = flagship(docs), carbon = rendered("gemini-4-carbon.md");
  assert.equal(model.id, "gemini-4-carbon");
  for (const body of [changeAfter(carbon, SPEC_HEADING, "<table>", '<table class="spec">'), changeAfter(carbon, SPEC_HEADING, "<td>", '<td colspan="2">'), change(carbon, "<th>\n\nModel code\n\n</th>\n", "")]) {
    const result = enrich(model, { ...docs, [model.url]: body });
    assert.match(result.identityError ?? "", /Model page specification table missing or ambiguous/);
    // Listed again with that page, the model is held: it is neither dropped nor published unread.
    assert.deepEqual(heldEntries(lineupOf({ ...docs, [model.url]: body })).map((e) => [e.id, e.reason]), [["gemini-4-carbon", "Its own page could not confirm it: Model page specification table missing or ambiguous"]]);
  }
  const surcharge = "Prompts above 200K tokens incur a surcharge of 2x.";
  const cases: [Record<string, string>, Partial<Record<FieldName, RegExp>>][] = [
    [{ [model.url]: change(carbon, "(PDF, Office, OpenDocument)\n", "(PDF, Office, OpenDocument),\nHolograms\n") }, { inputs: /Unrecognized inputs modality "Holograms"/ }],
    [{ [model.url]: change(carbon, "[**Thinking**](/docs/thinking)\n\nSupported (low, medium, high)", "[**Thinking**](/docs/thinking)\n\nSometimes") }, { reasoning: /Model page thinking capability missing or ambiguous/ }],
    [{ [model.url]: change(carbon, "Supported (low, medium, high)", "Supported (up to 32K thinking tokens)") }, { reasoning: /Unrecognized thinking support: "label=Supported \(up to 32K thinking tokens\)/ }],
    [{ [model.url]: change(carbon, "*   Stable: `gemini-4-carbon`", "*   Frozen: `gemini-4-carbon`") }, { availability: /Unrecognized version status "Frozen"/ }],
    // Pricing: text the tier layout does not account for is never inside a tier, so the rules for stray text see it.
    [{ [model.url]: change(carbon, STANDARD, `\nStandard\n\n${surcharge}\n\n<table>`) }, { pricing: /Unrecognized pricing section content/, access: /Standard pricing tier missing or ambiguous/ }],
    [{ [model.url]: changeAfter(carbon, STANDARD, "</table>\n\n* A customer", `</table>\n\n${surcharge}\n\n* A customer`) }, { pricing: /Unrecognized pricing section content: "\{% sup %\}\*\{% \/sup %\} A customer-submitted request/, access: /Pricing tiers missing or ambiguous/ }],
    [{ [model.url]: change(carbon, "query performed.\n\n\nBatch\n", `query performed.\n\n${surcharge}\n\nBatch\n`) }, { pricing: /Unrecognized pricing condition: "Prompts above 200K tokens incur a surcharge of 2x\."/, access: /Pricing tiers missing or ambiguous/ }],
    [{ [model.url]: change(carbon, "query performed.\n\n\nBatch\n", "query performed plus an extra token surcharge.\n\n\nBatch\n") }, { pricing: /Unrecognized standard pricing qualifier: "\* A customer-submitted request/ }],
    [{ [model.url]: change(carbon, "query performed.\n\n\nBatch\n", "query performed.\n\n* Prompts above 200K tokens incur a surcharge of 2x.\n\n\nBatch\n") }, { pricing: /Unrecognized pricing section content: "\{% sup %\}\*\{% \/sup %\} Prompts above 200K tokens incur a surcharge of 2x\."/, access: /Pricing tiers missing or ambiguous/ }],
    [{ [model.url]: change(carbon, "Gemini 4 Carbon is not available on the Free tier. Every token", "Gemini 4 Carbon is not available on the Free tier. Every token above 200K costs twice the normal rate. Every token") }, { pricing: /Unrecognized pricing note: "Every token above 200K costs twice the normal rate\."/, access: /Unrecognized pricing note/ }],
    [{ [model.url]: change(carbon, STANDARD, "\nStandard pricing\n\n<table>") }, { pricing: /Unrecognized pricing section content: "\{% table %\}"/, access: /Standard pricing tier missing/ }],
    [{ [model.url]: changeAfter(carbon, STANDARD, "$4.00", "From $4.00") }, { pricing: /Unrecognized price conditions: "From \$4\.00"/ }],
    [{ [model.url]: changeAfter(carbon, STANDARD, "</tbody>", "<tr>\n<td>\n\nLong-context surcharge\n\n</td>\n<td>\n\nNot available\n\n</td>\n<td>\n\n2x above 200K tokens\n\n</td>\n</tr>\n</tbody>") }, { pricing: /Unrecognized standard pricing row: "Long-context surcharge"/ }],
    [{ [model.url]: change(carbon, "## Pricing {#pricing}\n", "## Pricing {#pricing}\n\nPrices double above 200K input tokens.\n") }, { pricing: /Unrecognized pricing condition: "Prices double above 200K input tokens\."/ }],
    [{ [model.url]: change(carbon, "## Pricing {#pricing}\n", "## Pricing {#pricing}\n\n> Prices double above 200K input tokens.\n") }, { pricing: /Unrecognized pricing section content: "\{% callout type="quote" %\}"/ }],
    [{ [PRICING]: changeAfter(rendered("pricing.md"), "## Gemini 4 Carbon {#gemini-4-carbon}", "$4.00", "$4.50") }, { pricing: /\(\$4 \/ \$20\) and pricing page \(\$4\.5 \/ \$20\) disagree/ }],
    [{ [DEPRECATIONS]: change(rendered("deprecations.md"), "`gemini-4-carbon`\n\n</td>\n<td>\n\nNovember 10, 2026", "`gemini-4-carbon`\n\n</td>\n<td>\n\nMid-November 2026") }, { availability: /Unrecognized release date: "Mid-November 2026"/ }],
  ];
  // A quote is read as the note it is, in either rendering of its label; a status stated in any quote holds the fields that depend on it.
  const ownNote = "> **Note:**\n> \n> Gemini 4 Carbon is not available on the Free tier. Every", pricingHeading = "## Pricing {#pricing}\n";
  cases.push(
    [{ [model.url]: change(carbon, pricingHeading, pricingHeading + "\n> Note: Rates shown are for prompts of up to 200K tokens; longer prompts are billed at a higher rate.\n") }, { pricing: /Unrecognized pricing note: "Rates shown are for prompts of up to 200K tokens/, access: /Unrecognized pricing note/ }],
    [{ [model.url]: change(carbon, ownNote, "> Note: Gemini 4 Carbon is not available on the Free tier or on the Google AI Pro plan. Every") }, { access: /Model page and pricing page disagree on free-tier availability/ }],
    [{ [model.url]: change(carbon, ownNote, "> Note: Gemini 4 Carbon is not available on the Free tier. Every") }, {}],
  );
  for (const quote of ["> Note: `gemini-4-carbon` is deprecated.", "> **Key Point:** Gemini 4 Carbon is deprecated.", "> Gemini 4 Carbon is deprecated.", "> Info: Gemini 4 Carbon is deprecated.", "> Tip: Gemini 4 Carbon is deprecated."]) {
    cases.push([{ [model.url]: change(carbon, pricingHeading, quote + "\n\n" + pricingHeading) }, { access: /Model page states its status in a callout/, availability: /Model page states its status in a callout/ }]);
  }
  // The tiers end where the page stops marking them: a footnote the last table does not mark, a table under an unknown title and a
  // footnote found only after the last tier are outside every tier, and a condition in another tier's notes is not passed over.
  const searchNote = "* A customer-submitted request to Gemini may result in one or\nmore queries to Google Search. You will be charged for each individual search\nquery performed.\n";
  const longer = "Rates shown are for prompts of up to 200K tokens; longer prompts are billed at a higher rate.";
  const lastNote = "* Discounts and model availability are subject to change.\n", everyTier = "* Prompts above 200K tokens are billed at twice these rates in every tier.\n";
  const unexplained = carbon.replace(searchNote, ""), oneCell = "<table>\n<tr>\n<td>\n\n$8.00\n\n</td>\n</tr>\n</table>\n";
  assert.equal(carbon.split(searchNote).length, 3);
  cases.push(
    [{ [model.url]: change(carbon, lastNote, lastNote + "\n" + everyTier) }, { pricing: /Unrecognized pricing section content: "\{% sup %\}\*\{% \/sup %\} Prompts above 200K tokens are billed at twice/ }],
    [{ [model.url]: change(carbon, lastNote, everyTier) }, { pricing: /Unrecognized footnote in the Contributor pricing tier: "\* Prompts above 200K tokens are billed at twice/ }],
    // Outside the Standard tier only the reviewed footnotes are accepted, whatever their wording, and a note may not date a price.
    [{ [model.url]: change(carbon, lastNote, "* Prompts of 200K tokens or longer are billed at twice these rates in every tier.\n") }, { pricing: /Unrecognized footnote in the Contributor pricing tier: "\* Prompts of 200K tokens or longer/ }],
    [{ [model.url]: change(carbon, lastNote, "* From January 1, 2027, Standard input costs $5.00 per 1M tokens.\n") }, { pricing: /Unrecognized footnote in the Contributor pricing tier: "\* From January 1, 2027/ }],
    [{ [model.url]: change(carbon, "> receive an email invite and see a banner in Google AI Studio.", "> receive an email invite. From January 1, 2027, Standard input costs $5.00 per 1M tokens.") }, { pricing: /Unrecognized dated price statement: "From January 1, 2027, Standard input costs \$5\.00 per 1M tokens\."/ }],
    // A footnote under any number of stars is a footnote wherever it stands, never a sentence of the page.
    [{ [model.url]: change(carbon, lastNote, lastNote + "\n** " + longer + "\n") }, { pricing: /Unrecognized pricing section content: "\{% sup %\}\*\*\{% \/sup %\} Rates shown/ }],
    [{ [model.url]: change(carbon, pricingHeading, pricingHeading + "\n** " + longer + "\n") }, { pricing: /Unrecognized pricing section content: "\{% sup %\}\*\*\{% \/sup %\} Rates shown/ }],
    [{ [model.url]: change(carbon, lastNote, lastNote + "\n* **Long prompts:** " + longer + "\n") }, { pricing: /Unrecognized pricing section content: "\{% sup %\}\*\{% \/sup %\} \*\*Long prompts:\*\* Rates shown/ }],
    [{ [model.url]: change(carbon, pricingHeading, pricingHeading + "\n * " + longer + "\n") }, { pricing: /Unrecognized pricing section content: "\{% sup %\}\*\{% \/sup %\} Rates shown/ }],
    [{ [model.url]: change(carbon, lastNote, lastNote + "\n***** " + longer + "\n") }, { pricing: /Unrecognized pricing section content: "\{% sup %\}\*\*\*\*\*\{% \/sup %\} Rates shown/ }],
    // Nothing is read after the last tier, so nothing is accepted there, in any spelling.
    [{ [model.url]: change(carbon, lastNote, lastNote + "\nLonger prompts are billed at a higher rate.\n") }, { pricing: /Unrecognized text after the pricing tiers: "Longer prompts are billed at a higher rate\."/ }],
    [{ [model.url]: change(carbon, lastNote, lastNote + "\n*Rates shown are for prompts of up to **200K tokens**; longer prompts are billed at a higher rate.\n") }, { pricing: /Unrecognized text after the pricing tiers: "\*Rates shown/ }],
    [{ [model.url]: change(carbon, lastNote, lastNote + "\n* *Long prompts* **billed at a higher rate**\n") }, { pricing: /Unrecognized pricing section content: "\{% sup %\}\*\{% \/sup %\} \*Long prompts\*/ }],
    [{ [model.url]: changeAfter(carbon, STANDARD, "[No](/docs/terms)", "[No](/docs/terms)**") }, { pricing: /Standard pricing table marks a footnote that is not under it: "No\*\*"/ }],
    // An indented quote is a quote.
    [{ [model.url]: change(carbon, pricingHeading, pricingHeading + "\n   > " + longer + "\n") }, { pricing: /Unrecognized pricing section content: "\{% callout type="quote" %\}"/ }],
    [{ [model.url]: change(carbon, lastNote, lastNote + "\n* Token counts include every modality.\n") }, { pricing: /Unrecognized pricing section content: "\{% sup %\}\*\{% \/sup %\} Token counts include every modality\."/ }],
    [{ [model.url]: change(carbon, lastNote, lastNote + "\nLong context\n\n" + oneCell) }, { pricing: /Unrecognized pricing section content: "\{% table %\}"/ }],
    [{ [model.url]: unexplained }, { pricing: /Standard pricing table marks a footnote that is not under it/ }],
    [{ [model.url]: change(unexplained, lastNote, lastNote + "\n" + searchNote) }, { pricing: /Unrecognized pricing section content: "\{% sup %\}\*\{% \/sup %\} A customer-submitted request/ }],
    [{ [model.url]: changeAfter(carbon, "\nPriority\n", "query performed.", "query performed. Prompts above 200K tokens are billed at twice these rates.") }, { pricing: /Unrecognized footnote in the Priority pricing tier: "Prompts above 200K tokens are billed at twice these rates\."/ }],
    [{ [model.url]: change(carbon, "> receive an email invite and see a banner in Google AI Studio.", "> receive an email invite. Standard rates double above 200K tokens.") }, { pricing: /Unrecognized pricing condition: "Standard rates double above 200K tokens\."/ }],
    // A pricing page that could not be translated still names its sections: the model is found there and its section refused, not passed over.
    [{ [PRICING]: "{% note %}\n\n" + rendered("pricing.md") }, { pricing: /Unrecognized pricing section content: "> \*\*Note:\*\*"/, access: /Pricing tiers missing or ambiguous/ }],
    [{ [PRICING]: changeAfter(rendered("pricing.md"), "## Gemini 4 Carbon {#gemini-4-carbon}", "</table>", "") }, { pricing: /Unrecognized pricing section content: "<table>"/, access: /Unrecognized pricing note: "The Gemini API Contributor Tier/ }],
    [{ [PRICING]: "\x60\x60\x60\n{% note %}\n\x60\x60\x60\n\n" + changeAfter(rendered("pricing.md"), "## Gemini 4 Carbon {#gemini-4-carbon}", "$4.00", "$4.50") }, { pricing: /\(\$4 \/ \$20\) and pricing page \(\$4\.5 \/ \$20\) disagree/ }],
    // A tag shown in a code sample does not make the page a tagged one.
    [{ [model.url]: "\x60\x60\x60\n{% table %}\n\x60\x60\x60\n\n" + carbon }, {}],
  );
  for (const [replace, failing] of cases) onlyFails(enrich(model, { ...docs, ...replace }), failing);
  // A verified price is kept, with its own date, when the page stops being readable.
  const verified = enrich(model, docs, {}, t1).fields, later = enrich(model, { ...docs, ...cases[4][0] }, verified, t2);
  assert.deepEqual([fieldDisplay(later.fields.pricing), later.fields.pricing?.value, later.fields.pricing?.verifiedAt, later.fields.pricing?.failedAt], ["kept", CARBON_VALUES.pricing, t1, t2]);
});

test("rendered docs: a lineup entry the translation cannot read is held, never dropped or published", () => {
  const docs = renderedDocs(), lineup = rendered("models.md");
  const neon = "Gemini 4 Neon — ", allModels = "## All Gemini 4 models {#all-gemini-4-models}";
  const held = (body: string) => { const built = lineupOf({ ...docs, [LINEUP]: body }); return [built.flagshipId, built.entries.map((m) => m.id), heldEntries(built).map((e) => [e.id, e.reason])]; };
  const without = TODAY_IDS.filter((id) => id !== "gemini-4-neon"), hold = "Its lineup entry says something this site cannot classify: ";
  // A badge, in the place the linked cards put theirs: a reviewed one is read, any other holds the model.
  assert.deepEqual(held(change(lineup, neon, neon + "Preview — ")), ["gemini-4-carbon", without, []]);
  assert.deepEqual(held(change(lineup, neon, neon + "Limited — ")), ["gemini-4-carbon", without, [["gemini-4-neon", hold + 'unreviewed badge "Limited"']]]);
  assert.deepEqual(held(change(lineup, allModels, "> **Note:**\n> \n> Gemini 4 Neon is currently in preview.\n\n" + allModels)), ["gemini-4-carbon", without, [["gemini-4-neon", hold + 'callout: "Gemini 4 Neon is currently in preview."']]]);
  // Unreviewed wording in both of an entry's slots holds it; one reviewed slot still states it out.
  const reworded = change(change(lineup, "Live Interactions (WebRTC & WebSocket) only", "REST only"), "(Live Interactions API, `v1beta`)", "(Private access)");
  assert.deepEqual(held(reworded), ["gemini-4-carbon", TODAY_IDS, [["gemini-live-duplex-1", hold + 'unreviewed annotation "Private access"; unreviewed API line "REST only"']]]);
  assert.deepEqual(held(change(lineup, "Live Interactions (WebRTC & WebSocket) only", "REST only")), ["gemini-4-carbon", TODAY_IDS, []]);
  // A card that lost its title or its links is a held entry under its model code.
  const titleLine = lineup.split("\n").find((line) => line.startsWith(neon))!;
  assert.deepEqual(held(change(lineup, titleLine + "\n", "")), ["gemini-4-carbon", [...without, "gemini-4-neon"], [["gemini-4-neon", 'Listed by the provider, but unreadable: Card in "Gemini 4" without a title']]]);
  assert.deepEqual(held(change(lineup, "[Try in AI Studio](https://aistudio.google.com/prompts/new_chat?model=gemini-4-neon) [/docs/models/gemini-4-neon](/docs/models/gemini-4-neon)\n", "")),
    ["gemini-4-carbon", [...without, "gemini-4-neon"], [["gemini-4-neon", 'Listed by the provider, but unreadable: Card in "Gemini 4" without a single model page link']]]);
  // A link to a model's page followed by one phrase may be a card without a badge or a sentence: the model is held, neither
  // moved to that position nor passed over. A title without the dash is not read as one.
  const first = lineup.split("\n").find((line) => line.startsWith("Gemini 4 Carbon — "))!;
  assert.deepEqual(held(change(lineup, first, "[Gemini 4 Neon](/docs/models/gemini-4-neon) — now generally available.\n\n" + first)), ["gemini-4-carbon", without, [["gemini-4-neon", hold + "a linked entry without a badge"]]]);
  assert.deepEqual(held(change(lineup, neon, "Gemini 4 Neon: ")), ["gemini-4-carbon", [...without, "gemini-4-neon"], [["gemini-4-neon", 'Listed by the provider, but unreadable: Card in "Gemini 4" without a title']]]);
  assert.deepEqual(held(change(lineup, first, "[Our fast model](/docs/models/gemini-4-neon) — still supported — and now generally available.\n\n" + first)), ["gemini-4-carbon", without, [["gemini-4-neon", hold + "a linked entry without a badge"]]]);
  // In the page's introduction the same lines are the sentences they read as: a link in prose there is not an entry.
  for (const text of ["now generally available.", "still supported — and now generally available."]) assert.deepEqual(held("[Gemini 4 Neon](/docs/models/gemini-4-neon) — " + text + "\n\n" + lineup), ["gemini-4-carbon", TODAY_IDS, []], text);
  // A page with neither form is a failed discovery: the stored lineup stays.
  assert.throws(() => discover({ ...docs, [LINEUP]: "<!doctype html><title>Google AI Studio</title>" }), /Lineup document has no section of cards or models/);
});

test("rendered docs: every quote is a callout, only the known tier names are tiers, and a tier keeps one footnote for each mark", () => {
  const callout = (type: string, ...lines: string[]) => [`{% callout type="${type}" %}`, ...lines.map((line) => "  " + line), "{% /callout %}"].join("\n");
  // Both renderings of a label give the tagged form's type; the text keeps a label it began with, as it does in the tagged form.
  assert.equal(taggedForm("> **Note:** a\n> b"), callout("note", " a", "b"));
  assert.equal(taggedForm("> Note: a\n> b"), callout("note", "Note: a", "b"));
  assert.equal(taggedForm("> **Warning:**\n> \n> a"), callout("warning", "", "", "a"));
  // Any other quote is a callout of a type no rule reads as a note: its text is still scanned, and a pricing section refuses it.
  assert.equal(taggedForm("> **Key Point:** a"), callout("quote", " a"));
  assert.equal(taggedForm("> Tip: a"), callout("quote", "Tip: a"));
  assert.equal(taggedForm("> a\n\ntext"), callout("quote", "a") + "\n\ntext");
  // A tag inside fenced code, quoted or not, is a sample; one in the text is a tagged page, which is not rewritten.
  const sample = taggedForm("\x60\x60\x60\n{% table %}\n\x60\x60\x60\n\n> \x60\x60\x60\n> {% card %}\n> \x60\x60\x60\n\n> **Note:** a");
  assert.ok(sample.endsWith(callout("note", " a")) && !sample.includes("{% table") && !sample.includes("{% card"));
  const mixed = "{% note %}\n\n> **Note:** a";
  assert.equal(taggedForm(mixed), mixed);

  const table = (mark = "") => `<table>\n<tr>\n<td>\n\nPrice${mark}\n\n</td>\n</tr>\n</table>\n`;
  assert.ok(taggedForm(`Standard\n\n${table()}`).includes('{% tabs %}\n{% tab title="Standard" %}\n{% table %}'));
  for (const title of ["Long context", "Standard pricing", "standard", "Enterprise"]) assert.ok(!taggedForm(`${title}\n\n${table()}`).includes("{% tab "), title);
  // One footnote for the table's one mark stays in the tier, and the tiers go on.
  const kept = taggedForm(`Standard\n\n${table("*")}\n* a\nb\n\nBatch\n\n${table()}`);
  assert.ok(kept.includes("{% /table %}\n\n{% sup %}*{% /sup %} a\nb\n{% /tab %}"));
  assert.deepEqual([kept.split("{% tabs %}").length, kept.split("{% /tabs %}").length, kept.split("{% tab title=").length], [2, 2, 3]);
  // A footnote without a mark, or one more than the marks, follows the tiers.
  assert.ok(taggedForm(`Standard\n\n${table()}\n* a\n`).includes("{% /tab %}\n{% /tabs %}\n\n{% sup %}*{% /sup %} a"));
  assert.ok(taggedForm(`Standard\n\n${table("*")}\n* a\n\n* b\n`).includes("{% sup %}*{% /sup %} a\n{% /tab %}\n{% /tabs %}\n\n{% sup %}*{% /sup %} b"));
  // The same for "**": the tier keeps the footnote of each mark its table carries, once, and two cells that share a mark share it.
  assert.ok(taggedForm(`Standard\n\n${table("**")}\n** a\n\n* b\n`).includes("{% sup %}**{% /sup %} a\n{% /tab %}\n{% /tabs %}\n\n{% sup %}*{% /sup %} b"));
  assert.ok(taggedForm(`Standard\n\n${table("*")}\n** a\n`).includes("{% /tab %}\n{% /tabs %}\n\n{% sup %}**{% /sup %} a"));
  const shared = "<table>\n<tr>\n<td>\n\nA*\n\n</td>\n<td>\n\nB*\n\n</td>\n</tr>\n</table>\n";
  assert.ok(taggedForm(`Standard\n\n${shared}\n* a\n\n* b\n`).includes("{% sup %}*{% /sup %} a\n{% /tab %}\n{% /tabs %}\n\n{% sup %}*{% /sup %} b"));
  // Emphasis at the end of a cell is not a mark.
  assert.ok(taggedForm(`Standard\n\n${table().replace("Price", "*Price*")}\n* a\n`).includes("{% /tab %}\n{% /tabs %}\n\n{% sup %}*{% /sup %} a"));
  // A footnote is tagged wherever it stands. A list item, a label, bold text and a rule of stars are not footnotes.
  assert.equal(taggedForm("text\n\n** a\nb\n\n* c"), "text\n\n{% sup %}**{% /sup %} a\nb\n\n{% sup %}*{% /sup %} c");
  for (const line of ["*   item", "  *   item", "**Bold** text", "*italic* text", "*[a](b) and\n[c](d)*", "***", "*", "* ", "    * a"]) assert.equal(taggedForm(line), line);
  // A card's "*Label* **value**" line is one on the lineup page only: anywhere else it is a footnote like any other.
  assert.equal(taggedForm("* *Long prompts* **billed at a higher rate**"), "{% sup %}*{% /sup %} *Long prompts* **billed at a higher rate**");
  assert.ok(taggedForm("a — b\n\n* *Model code* **a-1**", true).includes("* *Model code* **a-1**\n\n{% /card %}"));
  // Without a space after its stars it is a footnote unless a later star of the paragraph closes them, as emphasis is closed.
  assert.equal(taggedForm("*Rates apply.\nSee above."), "{% sup %}*{% /sup %} Rates apply.\nSee above.");
  // Whatever its text opens with, however many stars it has, and indented by up to three spaces.
  assert.equal(taggedForm("* **Long prompts:** a"), "{% sup %}*{% /sup %} **Long prompts:** a");
  assert.equal(taggedForm("  ** *Note:* a"), "{% sup %}**{% /sup %} *Note:* a");
  assert.equal(taggedForm("***** a"), "{% sup %}*****{% /sup %} a");
  assert.equal(taggedForm("*  a"), "{% sup %}*{% /sup %} a");
  assert.equal(taggedForm("**Rates apply."), "{% sup %}**{% /sup %} Rates apply.");
  // A badge is one word: a link followed by anything else is a card with an empty badge under a "## " heading, and a sentence above it.
  const link = "[T](/docs/models/t) — ";
  assert.ok(taggedForm("## S\n\n" + link + "Stable — text", true).includes('{% card badge="Stable" description="text" href="/docs/models/t" title="T" variant="model" /%}'));
  for (const text of ["still supported — text", "text"]) {
    assert.ok(taggedForm("## S\n\n" + link + text, true).includes(`{% card badge="" description="${text}" href="/docs/models/t" title="T" variant="model" /%}`), text);
    for (const above of ["", "## S\n\n# T\n\n"]) assert.ok(!taggedForm(above + link + text, true).includes("{% card"), text);
  }
  // In a quote it is part of the callout, whose own rules read all of its text.
  assert.equal(taggedForm("> * a"), callout("quote", "* a"));
  // A quote indented by up to three spaces is a quote; four spaces are code.
  assert.equal(taggedForm("   > Note: a"), callout("note", "Note: a"));
  assert.equal(taggedForm("    > a"), "    > a");
});

test("rendered docs: 2 MiB hostile documents are translated and read in linear time", () => {
  const size = 2 * 1024 * 1024;
  const fill = (unit: string) => unit.repeat(Math.ceil(size / unit.length)).slice(0, size);
  const cases: Record<string, string> = {
    "opening tables": fill("<table>\n"), "open cells": fill("<table>\n<tr>\n<td>\n"), "empty tables": fill("<table>\n</table>\n"), "one-cell tables": fill("<table>\n<tr>\n<td>\na\n</td>\n</tr>\n</table>\n"),
    "tier titles": fill("Standard\n\n"), "tier titles over open tables": fill("Standard\n\n<table>\n"), "tier titles and notes": fill("Standard\n\n> **Note:**\n> a\n\n"), "notes": fill("> **Note:** a\n"), "one quote": fill("> a\n"), "bare notes": fill("> Note: a\n\n"), "fenced tags": fill("\x60\x60\x60\n{% a %}\n\x60\x60\x60\n"), "footnotes": fill("* a\n\n"), "starred lines": fill("** a\n"), "indented quotes": fill("   > a\n"),
    "footnotes under a tier": ("Standard\n\n<table>\n<tr>\n<td>\na*\n</td>\n</tr>\n</table>\n\n" + fill("* a\n\n")).slice(0, size),
    "notes with open fences": fill("> **Note:**\n> ```\n\n"), "heading ids": fill("## a {#a}\n"), "one heading of {#": "## " + fill("{#"), "spec lists": fill("*   *a* **b**\n\n"),
    "linked cards": fill("[a](/docs/models/a) — b — c\n\n"), "titled cards": fill("a — b\n\n*   *a* **b**\n\n[a](/docs/models/a)\n\n"), "one line of links": fill("[a](b) "), "labels": fill("**a**\nb\n"),
  };
  // The translation alone, at the size limit.
  for (const [name, payload] of Object.entries(cases)) {
    const started = performance.now();
    taggedForm(payload, true);
    assert.ok(performance.now() - started < 2_000, `${name}: ${Math.round(performance.now() - started)} ms`);
  }
  // Then what reads the translation, alone and inside today's pages where the parsers look. These payloads
  // are up to a million lines or blocks where the older test's are one line, so each read is timed on its
  // own and has more room: anything worse than linear takes minutes at this size.
  const base = renderedDocs(), model = discover(base).models[0];
  for (const name of ["one-cell tables", "tier titles and notes", "titled cards"]) {
    const payload = cases[name];
    for (const docs of [
      { [LINEUP]: payload, [model.url]: payload, [PRICING]: payload, [DEPRECATIONS]: payload },
      { [LINEUP]: change(base[LINEUP], "## Gemini 4 {#gemini-4}\n", "## Gemini 4 {#gemini-4}\n\n" + payload + "\n"), [model.url]: change(change(base[model.url], "**Inputs**", payload + "\n**Inputs**"), STANDARD, "\nStandard\n\n" + payload + "\n<table>"),
        [PRICING]: base[PRICING].replace("> **Note:**", payload + "\n> **Note:**"), [DEPRECATIONS]: base[DEPRECATIONS].replace("<table>", payload + "\n<table>") },
    ]) {
      for (const [step, read] of Object.entries({ discovery: () => discover(docs), confirmation: () => adapter.confirm(context(model, docs)), fields: () => enrich(model, docs) })) {
        const started = performance.now();
        try { read(); } catch { /* time is the point */ }
        assert.ok(performance.now() - started < 10_000, `${name}, ${step}: ${Math.round(performance.now() - started)} ms`);
      }
    }
  }
});
