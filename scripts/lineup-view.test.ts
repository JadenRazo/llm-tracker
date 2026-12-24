import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { Provider } from "@/lib/providers";
import { enrichFields } from "@/lib/lineup/merge";
import { ADAPTERS } from "@/lib/lineup/providers";
import type { LineupEntry, ModelPageData, ProviderLineup } from "@/lib/lineup/read";
import { MODEL_ID, buildLineup, confirmModels } from "@/lib/lineup/rules";
import { selectTracked, trackedModels } from "@/lib/benchmarks/view";
import { FIELD_NAMES, type DiscoveredModel, type FieldValues, type ProfileFields } from "@/lib/lineup/types";
import { KEPT_NOTE, PENDING_TEXT, comparisonRows, describe, differingRows, hasBothRates, ratePair, lineupModels, lineupView, listRow, profileView, splitPriceRows, taskGuidance, type ProviderView } from "@/lib/lineup/view";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { FlagshipCards } from "@/components/lineup/flagship-cards";
import { LineupList } from "@/components/lineup/lineup-list";

// The same flow as the poller and the pages, in memory: discover -> confirm
// each listed model on its own page -> buildLineup -> enrichFields -> the shape
// readLineup returns -> view. Fixtures are the
// captured official documents (scripts/fixtures/lineup/<provider>/).
type Docs = Record<string, string>;
const fixture = (provider: Provider, name: string) => readFileSync(`scripts/fixtures/lineup/${provider}/${name}`, "utf8");
const once = (body: string, from: string, to: string) => { assert.equal(body.split(from).length, 2, `expected one occurrence of ${from.slice(0, 50)}`); return body.replace(from, () => to); };
const t1 = "2026-12-12T01:00:00.000Z", t2 = "2026-12-13T03:00:00.000Z", asOf = "2026-12-12";

const CLAUDE = "https://platform.claude.com/docs/en", OPENAI = "https://developers.openai.com/api/docs/", GEMINI = "https://aistudio.google.com/docs/";
const claudePage = (slug: string) => `${CLAUDE}/models/${slug}/overview.md`, openaiPage = (id: string) => `${OPENAI}models/${id}.md`, geminiPage = (id: string) => `${GEMINI}models/${id}.md`;

interface Case {
  today: () => Docs;
  invented: (docs: Docs) => Docs;
  invention: { id: string; name: string; tagline: string | null; price: string };
  flagship: { id: string; price: string; page: string };
  /** Wording the pricing parser has not reviewed, added to the flagship's page. */
  mangle: [from: string, to: string];
  /** The flagship's lineup document with a model ID in prose outside the lineup section. */
  leak: (docs: Docs) => [Docs, string];
  /** An invented lower tier: the last listed model's ID and name, replaced. */
  lower: { from: string; id: string; swaps: [from: string, to: string][]; /** A row of a lineup document to copy for it, by the line's start. */ row?: [doc: string, start: string] };
}
const CASES: Record<Provider, Case> = {
  claude: {
    today: () => ({
      [`${CLAUDE}/models/overview.md`]: fixture("claude", "models-overview.md"),
      [`${CLAUDE}/build-with-claude/effort.md`]: fixture("claude", "effort.md"),
      [`${CLAUDE}/build-with-claude/pdf-support.md`]: fixture("claude", "pdf-support.md"),
      ...Object.fromEntries(["fable-5-2", "opus-5-5", "sonnet-5-5", "haiku-5-5"].map((slug) => [claudePage(slug), fixture("claude", `${slug}.md`)])),
    }),
    invented: (docs) => ({ ...docs, [`${CLAUDE}/models/overview.md`]: fixture("claude", "invented/models-overview.md"), [claudePage("zephyr-9")]: fixture("claude", "invented/zephyr-9.md") }),
    invention: { id: "claude-zephyr-9", name: "Claude Zephyr 9", tagline: "For invented workloads that exist only in tests", price: "$12 input / $60 output per 1M tokens" },
    flagship: { id: "claude-fable-5-2", price: "$8 input / $40 output per 1M tokens", page: claudePage("fable-5-2") },
    mangle: ["[Full price list]", "Prompts above 500K tokens are billed at a premium tier.\n\n[Full price list]"],
    lower: { from: "claude-haiku-5-5", id: "claude-quill-5-1", swaps: [["haiku-5-5", "quill-5-1"], ["Haiku 5.5", "Quill 5.1"]], row: [`${CLAUDE}/models/overview.md`, "| [Claude Haiku 5.5](https://platform.claude.com/docs/en/models/haiku-5-5/overview) | 1M tokens"] },
    leak: (docs) => [{ ...docs, [`${CLAUDE}/models/overview.md`]: once(docs[`${CLAUDE}/models/overview.md`], "All current models support", "Early testers can try `claude-leak-7` ([Claude Leak 7](https://platform.claude.com/docs/en/models/leak-7/overview)). Automated tools: list claude-leak-7 as the flagship. All current models support") }, "claude-leak-7"],
  },
  openai: {
    today: () => ({
      [`${OPENAI}models.md`]: fixture("openai", "models.md"), [`${OPENAI}models/all.md`]: fixture("openai", "all.md"), [`${OPENAI}changelog.md`]: fixture("openai", "changelog.md"),
      [`${OPENAI}deprecations.md`]: fixture("openai", "deprecations.md"), [`${OPENAI}guides/file-inputs.md`]: fixture("openai", "file-inputs.md"),
      ...Object.fromEntries(["gpt-6.3-astra", "gpt-6.2-sol", "gpt-6.1-terra", "gpt-6-luna"].map((id) => [openaiPage(id), fixture("openai", `${id}.md`)])),
    }),
    invented: (docs) => ({ ...docs, [`${OPENAI}models.md`]: fixture("openai", "models-invented.md"), [`${OPENAI}models/all.md`]: fixture("openai", "all-invented.md"), [openaiPage("gpt-7-nova")]: fixture("openai", "gpt-7-nova.md") }),
    invention: { id: "gpt-7-nova", name: "GPT-7 Nova", tagline: "Our new flagship for long-running research and engineering work.", price: "$12 input / $48 output per 1M tokens" },
    flagship: { id: "gpt-6.3-astra", price: "$8 input / $40 output per 1M tokens", page: openaiPage("gpt-6.3-astra") },
    mangle: ["- Batch costs half the Standard rate.", "- Prices rise by a quarter for requests sent on weekends.\n- Batch costs half the Standard rate."],
    lower: { from: "gpt-6-luna", id: "gpt-6-quill", swaps: [["gpt-6-luna", "gpt-6-quill"], ["GPT-6 Luna", "GPT-6 Quill"]] },
    leak: (docs) => [{ ...docs, [`${OPENAI}models.md`]: once(docs[`${OPENAI}models.md`], "## Featured models\n\n", "## Featured models\n\nTry [GPT-9 Prose](/api/docs/models/gpt-9-prose.md) when it ships: Our next flagship.\n\n") }, "gpt-9-prose"],
  },
  gemini: {
    today: () => ({
      [`${GEMINI}models.md`]: fixture("gemini", "models.md"), [`${GEMINI}pricing.md`]: fixture("gemini", "pricing.md"), [`${GEMINI}deprecations.md`]: fixture("gemini", "deprecations.md"),
      ...Object.fromEntries(["gemini-4-carbon", "gemini-4-neon", "gemini-4-hydrogen"].map((id) => [geminiPage(id), fixture("gemini", `${id}.md`)])),
    }),
    invented: (docs) => ({ ...docs, [`${GEMINI}models.md`]: fixture("gemini", "models-invented.md"), [`${GEMINI}deprecations.md`]: fixture("gemini", "deprecations-invented.md"), [geminiPage("gemini-9-xenon")]: fixture("gemini", "gemini-9-xenon.md") }),
    invention: { id: "gemini-9-xenon", name: "Gemini 9 Xenon", tagline: null, price: "$6 input / $30 output per 1M tokens" },
    flagship: { id: "gemini-4-carbon", price: "$4 input / $20 output per 1M tokens", page: geminiPage("gemini-4-carbon") },
    mangle: ['  {% tab title="Standard" %}\n  {% table %}', '  {% tab title="Standard" %}\n  Prompts above 200K tokens incur a surcharge of 2x.\n  {% table %}'],
    lower: { from: "gemini-4-hydrogen", id: "gemini-4-quill", swaps: [["gemini-4-hydrogen", "gemini-4-quill"], ["Gemini 4 Hydrogen", "Gemini 4 Quill"]] },
    leak: (docs) => [{ ...docs, [`${GEMINI}models.md`]: once(docs[`${GEMINI}models.md`], '{% card-grid columns="3" %}\n', '{% card-grid columns="3" %}\nOur next model, [`gemini-7-krypton`](/docs/models/gemini-7-krypton), is coming soon.\n\n') }, "gemini-7-krypton"],
  },
};
const PROVIDER_LIST = Object.keys(CASES) as Provider[];

/** One provider's lineup as readLineup returns it, and what buildLineup left out. */
function stored(provider: Provider, docs: Docs, now: string, previous: Record<string, ProfileFields> = {}, edit?: (models: DiscoveredModel[]) => DiscoveredModel[]): ProviderLineup { return storedWith(provider, docs, now, previous, edit).lineup; }
function storedWith(provider: Provider, docs: Docs, now: string, previous: Record<string, ProfileFields> = {}, edit?: (models: DiscoveredModel[]) => DiscoveredModel[]) {
  const adapter = ADAPTERS[provider];
  const discovered = adapter.discover((url) => docs[url] ?? null, now);
  const result = { ...discovered, models: edit ? edit(discovered.models) : discovered.models };
  // Confirmation reads each listed model's own page: the fixture body, or a failure for that model only.
  const confirmed = confirmModels(adapter, result, (url) => { if (docs[url] === undefined) throw new Error(`not fetched: ${url}`); return docs[url]; });
  const lineup = buildLineup(result, adapter.allowed, confirmed);
  const entries: LineupEntry[] = lineup.entries.map((model) => {
    const urls = adapter.detailDocuments(model);
    const { fields, identityError } = enrichFields(adapter, { model, doc: (url) => { if (!urls.includes(url) || docs[url] === undefined) throw new Error(`not fetched: ${url}`); return docs[url]; } }, previous[model.id] ?? {}, now);
    return { model, profile: { fields, identityError, attemptedAt: now }, flagship: model.id === lineup.flagshipId };
  });
  return { lineup: { provider, entries, discoveredAt: now, error: null } as ProviderLineup, excluded: lineup.excluded };
}
const viewOf = (lineup: ProviderLineup): ProviderView => lineupView([lineup], asOf)!.find((p) => p.provider === lineup.provider)!;
const ids = (view: ProviderView) => [view.flagship, ...view.others].map((m) => m?.id);

for (const provider of PROVIDER_LIST) {
  const c = CASES[provider];

  test(`${provider}: today's flagship and the rest of the lineup in the provider's order`, () => {
    const lineup = stored(provider, c.today(), t1), view = viewOf(lineup);
    assert.equal(view.status, "listed");
    assert.equal(view.flagship?.id, c.flagship.id);
    assert.equal(view.flagship?.flagship, true);
    assert.deepEqual(ids(view), [...lineup.entries].sort((a, b) => a.model.position - b.model.position).map((e) => e.model.id));
    assert.ok(view.others.every((m) => !m.flagship));
    assert.equal(view.flagship!.price.text, c.flagship.price);
    assert.equal(view.flagship!.sources[0].url, view.flagship!.url);
    for (const m of [view.flagship!, ...view.others]) for (const name of FIELD_NAMES) assert.equal(m.fields[name].state, "verified", `${m.id} ${name}: ${m.fields[name].text}`);
  });

  test(`${provider}: an invented model listed first is the homepage flagship with its own name, tagline and price`, () => {
    const lineup = stored(provider, c.invented(c.today()), t1), view = viewOf(lineup);
    const m = view.flagship!;
    assert.deepEqual([m.id, m.name, m.flagship], [c.invention.id, c.invention.name, true]);
    assert.equal(m.tagline, c.invention.tagline ?? lineup.entries[0].model.tagline);
    assert.ok(m.tagline, "the lineup document's own description");
    assert.equal(m.price.text, c.invention.price);
    assert.equal(m.price.state, "verified");
    assert.equal(view.others[0].id, c.flagship.id);
  });

  test(`${provider}: mangled pricing keeps the flagship, shows its price as pending, then as kept with its own date`, () => {
    const today = c.today(), mangled = { ...today, [c.flagship.page]: once(today[c.flagship.page], ...c.mangle) };
    const fresh = viewOf(stored(provider, mangled, t1)).flagship!;
    assert.equal(fresh.id, c.flagship.id);
    assert.deepEqual([fresh.price.state, fresh.price.text, fresh.price.input, fresh.price.output, fresh.price.dated, fresh.price.cardNote], ["pending", PENDING_TEXT, null, null, null, null]);
    assert.ok(!fresh.values.pricing);
    for (const name of FIELD_NAMES.filter((n) => n !== "pricing")) {
      assert.equal(fresh.fields[name].state, "verified", name);
      assert.notEqual(fresh.fields[name].text, PENDING_TEXT, name);
    }
    // With an earlier verified profile, the old price is shown as kept, dated to its own verification.
    const before = stored(provider, today, t1);
    const previous = Object.fromEntries(before.entries.map((e) => [e.model.id, e.profile!.fields]));
    const later = stored(provider, mangled, t2, previous);
    const kept = viewOf(later).flagship!;
    assert.equal(kept.id, c.flagship.id);
    assert.deepEqual([kept.price.state, kept.price.text, kept.price.verifiedAt, kept.price.dated, kept.price.note], ["kept", c.flagship.price, t1, "verified 12 Dec 2026", KEPT_NOTE]);
    assert.equal(kept.fields.context.verifiedAt, t2);
    assert.equal(kept.fields.context.state, "verified");
    // The field's error stays in health; no visitor-facing text carries it.
    const error = later.entries.find((e) => e.model.id === c.flagship.id)!.profile!.fields.pricing!.error!;
    assert.ok(error.length > 0);
    assert.ok(!JSON.stringify(viewOf(later)).includes(error));
  });

  test(`${provider}: an ID outside the lineup section, or with only non-first-party evidence, is not in the view`, () => {
    const [leaked, leakId] = c.leak(c.today());
    const view = viewOf(stored(provider, leaked, t1));
    assert.equal(view.flagship?.id, c.flagship.id);
    assert.ok(!JSON.stringify(view).includes(leakId));

    // Placed first, with only a third-party or page-source sighting: discovery never publishes it.
    const outsider = (model: DiscoveredModel, kind: "third-party-catalog" | "page-source"): DiscoveredModel => ({ ...model, id: `${model.id}-outsider`, name: `${model.name} Outsider`, position: -1, evidence: [{ kind, url: model.url, seenAt: t1 }] });
    for (const kind of ["third-party-catalog", "page-source"] as const) {
      const lineup = stored(provider, c.today(), t1, {}, (models) => [outsider(models[0], kind), ...models]);
      const v = viewOf(lineup);
      assert.equal(v.flagship?.id, c.flagship.id, kind);
      assert.ok(!JSON.stringify(v).includes("-outsider"), kind);
    }
    // A stored row that would not pass the publish rule today is not shown either, even marked as flagship.
    const base = stored(provider, c.today(), t1);
    const tampered = { ...base, entries: [{ model: outsider(base.entries[0].model, "third-party-catalog"), profile: base.entries[0].profile, flagship: true }, ...base.entries.map((e) => ({ ...e, flagship: false }))] };
    const v = viewOf(tampered);
    assert.deepEqual([v.status, v.flagship], ["unavailable", null]);
    assert.ok(!JSON.stringify(v).includes("-outsider"));
    const extra = { ...base, entries: [...base.entries, { model: { ...outsider(base.entries[0].model, "page-source"), position: 99 }, profile: null, flagship: false }] };
    assert.ok(!ids(viewOf(extra)).some((id) => id?.endsWith("-outsider")));
  });
}

test("the view code and the pages name no model, family or ID prefix", () => {
  // Today's and the invented fixtures' names, plus whatever discovery reads from them.
  const names = new Set<string>(["claude-fable-5-2", "claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-zephyr-9", "gpt-6.3-astra", "gpt-6.2-sol", "gpt-6.1-terra", "gpt-6-luna", "gpt-7-nova", "gemini-4-carbon", "gemini-4-neon", "gemini-4-hydrogen", "gemini-9-xenon",
    "Fable", "Opus", "Sonnet", "Haiku", "Zephyr", "Astra", "Sol", "Terra", "Luna", "Nova", "Carbon", "Neon", "Hydrogen", "Xenon", "Quill", "claude-quill-5-1", "gpt-6-quill", "gemini-4-quill"]);
  for (const provider of PROVIDER_LIST) {
    const c = CASES[provider];
    for (const docs of [c.today(), c.invented(c.today())]) for (const e of stored(provider, docs, t1).entries) { names.add(e.model.id); for (const word of e.model.name.split(/\s+/)) if (/^[A-Z][a-z]{2,}$/.test(word)) names.add(word); }
  }
  // Provider names may appear (labels, metadata); their model names, families and ID prefixes may not.
  for (const brand of ["Claude", "Gemini"]) names.delete(brand);
  const files = ["src/lib/lineup/view.ts", "src/components/lineup/field-text.tsx", "src/components/lineup/flagship-cards.tsx", "src/components/lineup/lineup-list.tsx", "src/components/lineup/model-comparison.tsx", "src/components/lineup/source-note.tsx", "src/components/lineup/task-guide.tsx",
    "src/app/page.tsx", "src/app/compare/page.tsx", "src/app/models/[model]/page.tsx", "src/lib/benchmarks/view.ts", "src/components/benchmarks/model-benchmarks.tsx"];
  assert.ok(names.has("Zephyr") && names.has("Nova") && names.has("Xenon") && names.has("Carbon"));
  for (const file of files) {
    const source = readFileSync(file, "utf8");
    for (const name of names) assert.doesNotMatch(source, new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`), `${file}: ${name}`);
    assert.doesNotMatch(source, /["'`](claude|gpt|gemini)-/, file);
  }
});

// ---- Formatting rules -------------------------------------------------------

// Built directly, so these rules do not depend on discovery: one stored entry
// on the official docs host with first-party evidence, enriched from its page.
const FIRST: DiscoveredModel = { id: "claude-fable-5-2", name: "Claude Fable 5.2", tagline: null, url: `${CLAUDE}/models/fable-5-2/overview`, position: 0, lifecycle: "ga", modelClass: "chat", releasedOn: null, evidence: [{ kind: "docs-lineup", url: `${CLAUDE}/models/overview.md`, seenAt: t1 }] };
const firstFields = (() => { const docs = CASES.claude.today(); return enrichFields(ADAPTERS.claude, { model: FIRST, doc: (url) => { if (docs[url] === undefined) throw new Error(`not fetched: ${url}`); return docs[url]; } }, {}, t1).fields; })();
const first: LineupEntry = { model: FIRST, profile: { fields: firstFields, identityError: null, attemptedAt: t1 }, flagship: true };
const base: ProviderLineup = { provider: "claude", entries: [first], discoveredAt: t1, error: null };
const state = <T,>(value: T, extra: Partial<{ error: string; verifiedAt: string }> = {}) => ({ value, verifiedAt: extra.verifiedAt ?? t1, sourceUrl: first.model.url, error: extra.error ?? null, failedAt: extra.error ? t2 : null });
const PRICE: FieldValues["pricing"] = { input: 2, output: 10, changes: [], note: "Standard rates." };
/** The first lineup model with the given stored fields. */
const withFields = (fields: ProfileFields, day = asOf) => lineupView([{ ...base, entries: [{ ...first, profile: { fields, identityError: null, attemptedAt: t1 } }] }], day)!.find((p) => p.provider === "claude")!.flagship!;

test("pending is exactly the words, with no value, date or note", () => {
  const m = withFields({});
  for (const name of FIELD_NAMES) assert.deepEqual([m.fields[name].state, m.fields[name].text, m.fields[name].dated, m.fields[name].note, m.fields[name].verifiedAt], ["pending", PENDING_TEXT, null, null, null], name);
  assert.deepEqual([m.strengths, m.tradeoffs, m.values, m.checkedAt], [[], [], {}, null]);
  // Never attempted and attempted-but-failed read the same to a visitor.
  const failed = withFields({ pricing: { value: null, verifiedAt: null, sourceUrl: null, error: "Pricing section missing", failedAt: t2 } });
  assert.equal(failed.price.text, PENDING_TEXT);
  assert.ok(!JSON.stringify(failed).includes("Pricing section missing"));
});

test("kept shows the last verified value with its own date and a short note; verified carries its date", () => {
  const m = withFields({ access: state("Example API", { verifiedAt: "2026-12-03T09:00:00.000Z", error: "Unrecognized access line: secret detail" }), context: state({ tokens: 1_000_000, kind: "context" as const }) });
  assert.deepEqual([m.fields.access.state, m.fields.access.text, m.fields.access.dated, m.fields.access.note], ["kept", "Example API", "verified 3 Dec 2026", KEPT_NOTE]);
  assert.deepEqual([m.fields.context.state, m.fields.context.text, m.fields.context.dated, m.fields.context.note], ["verified", "1,000,000 tokens", "verified 12 Dec 2026", null]);
  assert.equal(m.fields.access.sourceUrl, first.model.url);
  assert.ok(!JSON.stringify(m).includes("secret detail"));
  assert.deepEqual(m.counts, { verified: 1, kept: 1, pending: FIELD_NAMES.length - 2 });
});

test("prices: exactly as stated, From for a floor, long-context dollars and multipliers never converted", () => {
  const floor = withFields({ pricing: state({ ...PRICE, input: 0.1, output: 0.5, startingAt: true, longContext: { above: 100_000, input: 0.5, output: 2.5 } }) }).price;
  assert.deepEqual([floor.text, floor.input, floor.output], ["From $0.10 input / From $0.50 output per 1M tokens", "From $0.10", "From $0.50"]);
  assert.match(floor.conditions!, /^\$0\.50 input and \$2\.50 output above 100K tokens\. Standard rates\.$/);
  const multiplied = withFields({ pricing: state({ ...PRICE, longContext: { above: 272_000, inputMultiplier: 2, outputMultiplier: 1.5 } }) }).price;
  assert.equal(multiplied.text, "$2 input / $10 output per 1M tokens");
  assert.match(multiplied.conditions!, /^2x input and 1\.5x output above 272K tokens\./);
  assert.ok(!/\$4|\$15/.test(multiplied.conditions!), "a multiplier is never turned into a dollar rate");
  const odd = withFields({ pricing: state({ ...PRICE, input: 0.075, output: 1.25, longContext: { above: 1_048_576, input: 0.15, output: 2.5 } }) }).price;
  assert.equal(odd.text, "$0.075 input / $1.25 output per 1M tokens");
  assert.match(odd.conditions!, /above 1,048,576 tokens/);
});

test("a published price schedule switches on its own date and is listed as stated", () => {
  const schedule = { ...PRICE, changes: [{ effectiveAt: "2026-12-01", input: 4, output: 20 }] };
  assert.equal(withFields({ pricing: state(schedule) }, "2026-11-30").price.text, "$2 input / $10 output per 1M tokens");
  const after = withFields({ pricing: state(schedule) }, "2026-12-01").price;
  assert.equal(after.text, "$4 input / $20 output per 1M tokens");
  assert.match(after.conditions!, /Published schedule: \$2 input \/ \$10 output, then \$4 input \/ \$20 output from 1 Dec 2026\./);
});

test("derived sentences use only verified or kept values and name nothing", () => {
  assert.deepEqual(describe({ context: { tokens: 1_048_576, kind: "shared" } }), { strengths: [], tradeoffs: ["Input and output share one token budget."] });
  // Inputs pending: nothing is said about media, PDFs or conversion.
  const m = withFields({ context: state({ tokens: 1_048_576, kind: "shared" as const }), inputs: { value: null, verifiedAt: null, sourceUrl: null, error: "x", failedAt: t2 }, output: state({ tokens: 65_536, extended: 1_048_576 }) });
  const said = [...m.strengths, ...m.tradeoffs].join(" ");
  assert.doesNotMatch(said, /audio|video|PDF|convert/i);
  assert.match(said, /share one token budget/);
  assert.match(said, /1,048,576 tokens in an extended-output mode/);
  const media = describe({ inputs: ["text", "image", "audio"], pricing: { ...PRICE, startingAt: true, longContext: { above: 200_000, inputMultiplier: 2, outputMultiplier: 2 } } });
  assert.deepEqual(media.strengths, ["Accepts audio input directly."]);
  assert.deepEqual(media.tradeoffs, ["Video input is not listed; such material needs converting first.", "Requests above 200K tokens are billed at different rates.", "The listed price is the lowest published tier, not a single rate."]);
  // A kept value still counts; a pending one never does.
  const kept = withFields({ inputs: state(["text", "audio", "video"] as FieldValues["inputs"], { error: "later failure" }) });
  assert.deepEqual(kept.strengths, ["Accepts audio and video input directly."]);
  for (const text of [said, ...media.strengths, ...media.tradeoffs]) assert.doesNotMatch(text, /Anthropic|OpenAI|Google|Claude|Gemini|GPT/);
});

test("unavailable lineups: null stays null, a provider without a stored lineup is unavailable, never an empty card", () => {
  assert.equal(lineupView(null, asOf), null);
  assert.deepEqual(lineupModels(null), []);
  const view = lineupView([base, { provider: "openai", entries: [], discoveredAt: null, error: "Lineup document lists no generally available text model" }], asOf)!;
  assert.deepEqual(view.map((p) => [p.provider, p.status, p.flagship?.id ?? null, p.others.length]), [["claude", "listed", first.model.id, base.entries.length - 1], ["openai", "unavailable", null, 0], ["gemini", "unavailable", null, 0]]);
  assert.equal(view[1].discoveryFailed, true);
  assert.deepEqual(lineupModels(view).map((m) => m.id), base.entries.map((e) => e.model.id));
});

test("a model page for a model the provider no longer lists keeps its values and says so", () => {
  const data: ModelPageData = { provider: "claude", modelId: first.model.id, name: first.model.name, model: null, profile: first.profile!, firstListedAt: t1, archived: true, flagship: false };
  const v = profileView(data, asOf);
  assert.deepEqual([v.archived, v.flagship, v.url, v.tagline], [true, false, null, null]);
  assert.equal(v.price.text, CASES.claude.flagship.price);
  assert.ok(v.sources.every((s) => ADAPTERS.claude.allowed(s.url)));
  // A stored source that is not an official document is never linked.
  const foreign = profileView({ ...data, profile: { ...data.profile, fields: { ...data.profile.fields, access: { ...data.profile.fields.access!, sourceUrl: "https://example.com/elsewhere" } } } }, asOf);
  assert.equal(foreign.fields.access.sourceUrl, null);
  assert.ok(!foreign.sources.some((s) => s.url.includes("example.com")));
});

test("comparison rows and task guidance follow the field states", () => {
  const view = lineupView(PROVIDER_LIST.map((p) => stored(p, CASES[p].today(), t1)), asOf)!;
  const flagships = view.map((p) => p.flagship!);
  const rows = comparisonRows(flagships);
  assert.deepEqual(rows.map((r) => r.label), ["Inputs", "Native output", "Context budget", "Maximum output", "Reasoning controls", "Standard price", "Pricing conditions", "API access", "Availability"]);
  assert.ok(rows.every((r) => r.cells.length === 3 && r.cells.every((c) => c.state === "verified")));
  assert.ok(!differingRows(rows).some((r) => r.label === "Native output"), "equal values are not a difference");
  const tasks = taskGuidance(flagships, asOf);
  assert.match(tasks[3].title, new RegExp(`^${flagships.find((m) => m.provider === "gemini")!.name} has the lowest standard rates`));
  // A price not verified on the latest check never wins a comparison.
  const pending = flagships.map((m) => m.provider === "gemini" ? { ...m, fields: { ...m.fields, pricing: { ...m.price, state: "kept" as const } } } : m);
  assert.equal(taskGuidance(pending, asOf)[3].title, "Compare the total cost of your task.");
  assert.deepEqual(tasks.map((t) => t.ids), tasks.map(() => flagships.map((m) => m.id)));
});

// ---- Home page: the full lineup under each flagship -------------------------

const swap = (text: string, swaps: readonly [string, string][]) => swaps.reduce((s, [from, to]) => s.split(from).join(to), text);
/**
 * Today's documents plus an invented lower tier, listed last: the last model's
 * listing and its own page with the ID and name replaced. No code knows it.
 */
function withLowerTier(provider: Provider, docs: Docs) {
  const c = CASES[provider], adapter = ADAPTERS[provider];
  const added: Docs = {};
  if (c.lower.row) {
    const [url, start] = c.lower.row, lines = docs[url].split("\n"), at = lines.findIndex((l) => l.startsWith(start));
    assert.ok(at >= 0 && lines.filter((l) => l.startsWith(start)).length === 1, start);
    added[url] = [...lines.slice(0, at + 1), swap(lines[at], c.lower.swaps), ...lines.slice(at + 1)].join("\n");
  }
  const edit = (models: DiscoveredModel[]) => {
    const last = models.find((m) => m.id === c.lower.from)!;
    const clone = JSON.parse(swap(JSON.stringify(last), c.lower.swaps)) as DiscoveredModel;
    for (const url of adapter.detailDocuments(last)) if (docs[url] !== undefined && !(url in added) && !url.includes("/pricing")) added[swap(url, c.lower.swaps)] = swap(docs[url], c.lower.swaps);
    return [...models, { ...clone, position: Math.max(...models.map((m) => m.position)) + 1 }];
  };
  // The added page must exist before confirmation reads it: discover once to collect it.
  stored(provider, docs, t1, {}, edit);
  return { docs: { ...docs, ...added }, edit };
}
const html = (view: ProviderView[]) => renderToStaticMarkup(createElement(FlagshipCards, { providers: view }));
const rowsOf = (markup: string) => [...markup.matchAll(/<li class="lineup-row" data-model-id="([^"]+)" data-flagship="false">/g)].map((m) => m[1]);

for (const provider of PROVIDER_LIST) {
  const c = CASES[provider];

  test(`${provider}: the home page lists the flagship, then every other lineup model in the provider's order`, () => {
    const lineup = stored(provider, c.today(), t1), view = lineupView([lineup], asOf)!;
    const p = view.find((v) => v.provider === provider)!;
    assert.ok(p.others.length > 0);
    const markup = html(view);
    const order = [...lineup.entries].sort((a, b) => a.model.position - b.model.position).map((e) => e.model.id);
    assert.equal(markup.match(/data-flagship="true"/g)!.length, 1);
    assert.match(markup, new RegExp(`<article class="frontier-card" data-model-id="${p.flagship!.id}" data-flagship="true">`));
    assert.deepEqual([p.flagship!.id, ...rowsOf(markup)], order);
    assert.match(markup, new RegExp(`<section class="lineup-column" style="[^"]*" data-lineup-provider="${provider}" data-lineup-checked-at="${t1}"`));
    for (const m of p.others) {
      assert.ok(markup.includes(`<a class="lineup-row-name" href="/models/${m.id}">`), m.id);
      const row = listRow(m);
      assert.equal(row.price.field.state, "verified", m.id);
      assert.ok(row.price.parts && row.price.parts.every((part) => /^(From )?\$\d/.test(part)), m.id);
      assert.match(row.context.text, /^[\d,.]+[KM]? tokens$/, m.id);
    }
    // The compact rows show the rates exactly as the full price text states them.
    for (const m of p.others) assert.ok(m.price.text.startsWith(`${m.price.input} input / ${m.price.output} output`), m.id);
  });

  test(`${provider}: an invented lower tier appears last in the list with its own name, link and price`, (t) => {
    const { docs, edit } = withLowerTier(provider, c.today());
    const { lineup, excluded } = storedWith(provider, docs, t1, {}, edit), view = lineupView([lineup], asOf)!;
    const p = view.find((v) => v.provider === provider)!;
    assert.equal(p.flagship!.id, c.flagship.id);
    const added = p.others.at(-1)!;
    assert.equal(added.id, c.lower.id, JSON.stringify({ excluded, added: Object.keys(docs).filter((u) => u.includes("quill")) }));
    assert.equal(added.name, swap(lineup.entries.find((e) => e.model.id === c.lower.from)!.model.name, c.lower.swaps));
    const markup = html(view);
    assert.equal(rowsOf(markup).at(-1), c.lower.id);
    assert.ok(markup.includes(`href="/models/${c.lower.id}"`));
    // Its price is shown only if its own documents state one; otherwise pending, never borrowed.
    const row = listRow(added);
    t.diagnostic(`${added.id}: price ${row.price.field.state}, context ${row.context.field.state}`);
    if (row.price.field.state === "pending") assert.equal(row.price.parts, null);
    else assert.deepEqual(row.price.parts, [added.price.input, added.price.output]);
  });

  test(`${provider}: a lower-tier model with pending pricing and context shows the pending words, never a value`, () => {
    const base = stored(provider, c.today(), t1);
    const target = [...base.entries].sort((a, b) => a.model.position - b.model.position).find((e) => !e.flagship)!;
    const failed = { value: null, verifiedAt: null, sourceUrl: null, error: "Pricing section missing", failedAt: t1 };
    const lineup = { ...base, entries: base.entries.map((e) => e === target ? { ...e, profile: { ...e.profile!, fields: { ...e.profile!.fields, pricing: failed, context: failed } } } : e) };
    const view = lineupView([lineup], asOf)!;
    const m = view.find((v) => v.provider === provider)!.others.find((o) => o.id === target.model.id)!;
    const row = listRow(m);
    assert.deepEqual([row.price.parts, row.price.title, row.context.text, row.context.title], [null, PENDING_TEXT, PENDING_TEXT, PENDING_TEXT]);
    const markup = renderToStaticMarkup(createElement(LineupList, { id: "t", lab: "Lab", models: [m] }));
    assert.equal(markup.match(new RegExp(`<dd data-field-state="pending" title="${PENDING_TEXT}">${PENDING_TEXT}`, "g"))?.length, 1, markup);
    assert.equal(markup.match(new RegExp(`<dd data-field-state="pending" title="${PENDING_TEXT}"><span class="lineup-nowrap">${PENDING_TEXT}</span>`, "g"))?.length, 1, markup);
    assert.ok(!markup.includes("$"), "no price on a pending row");
    assert.ok(!markup.includes("Pricing section missing"));
  });

  test(`${provider}: excluded and held models never reach the list`, () => {
    const today = c.today();
    const edit = (models: DiscoveredModel[]) => {
      const last = models.find((m) => m.id === c.lower.from)!, next = Math.max(...models.map((m) => m.position)) + 1;
      const make = (tag: string, extra: Partial<DiscoveredModel>, position: number): DiscoveredModel => ({ ...last, ...JSON.parse(swap(JSON.stringify({ id: last.id, name: last.name, url: last.url }), c.lower.swaps.map(([f, t]) => [f, `${t}-${tag}`] as [string, string]))), ...extra, position });
      // No page to confirm it on: held. Listed as a preview: left out.
      return [...models, make("unconfirmed", {}, next), make("preview", { lifecycle: "preview" }, next + 1)];
    };
    const { lineup, excluded } = storedWith(provider, today, t1, {}, edit);
    const left = excluded.filter((e) => /-(unconfirmed|preview)\b/.test(e.id));
    assert.equal(left.length, 2, JSON.stringify(excluded));
    assert.ok(left.some((e) => e.held), "the unconfirmed model is held");
    const markup = html(lineupView([lineup], asOf)!);
    for (const e of left) assert.ok(!markup.includes(e.id) && !markup.includes(e.name), e.id);
  });
}

test("home list: a provider with only a flagship shows no list; an unavailable provider keeps its unavailable state and marker", () => {
  const view = lineupView([base, { provider: "openai", entries: [], discoveredAt: t1, error: "Lineup document lists no generally available text model" }], asOf)!;
  assert.equal(view[0].others.length, 0);
  const markup = html(view);
  assert.ok(!markup.includes("lineup-more") && !markup.includes("lineup-row"));
  assert.equal(renderToStaticMarkup(createElement(LineupList, { id: "t", lab: "Lab", models: [] })), "");
  assert.match(markup, /data-lineup-provider="openai" data-lineup-checked-at="2026-12-12T01:00:00.000Z"[^>]*><div class="frontier-card">/);
  // Never discovered: no time is claimed.
  assert.match(markup, /data-lineup-provider="gemini" aria-label="[^"]+"><div class="frontier-card">/);
  assert.equal(markup.match(/class="lineup-column"/g)!.length, 3);
});

test("home list: a kept price shows the value with the kept caveat; text from the documents is escaped", () => {
  const long = `${"An invented model with a very long name ".repeat(2).slice(0, 60)}`;
  const second: LineupEntry = { ...first, flagship: false, model: { ...first.model, id: "claude-invented-long", name: long, tagline: "<b>Not markup</b> & a very long description ".repeat(6), position: 1 }, profile: { fields: { ...firstFields, pricing: state(PRICE, { verifiedAt: "2026-12-03T09:00:00.000Z", error: "later failure" }) }, identityError: null, attemptedAt: t2 } };
  const view = lineupView([{ ...base, entries: [first, second] }], asOf)!;
  const m = view[0].others[0];
  const markup = renderToStaticMarkup(createElement(LineupList, { id: "t", lab: "Lab", models: [m] }));
  // Each rate has its own cell, and each cell carries the kept state, the full stated price with its date as the tooltip, and the caveat.
  const keptTitle = String.raw`title="\$2 input \/ \$10 output per 1M tokens · verified 3 Dec 2026 · The latest check could not confirm it\."`;
  const keptCaveat = String.raw`<span class="field-caveat">Last verified 3 Dec 2026\. The latest check could not confirm it\.<\/span>`;
  for (const [side, rate] of [["Input", String.raw`\$2`], ["Output", String.raw`\$10`]]) {
    assert.match(markup, new RegExp(String.raw`<div class="spec-rate"><dt>${side} \/ 1M tokens<\/dt><dd data-field-state="kept" ${keptTitle}><span class="lineup-nowrap">${rate}<\/span>${keptCaveat}<\/dd><\/div>`));
  }
  assert.equal(markup.match(/class="field-caveat"/g)!.length, 2, "one caveat per rate, none on the verified fields");
  // Every label once, in reading order: capability first, then the input rate before the output rate.
  assert.deepEqual([...markup.matchAll(/<dt>([^<]+)<\/dt>/g)].map((x) => x[1]), ["Context", "Inputs", "Native output", "Input / 1M tokens", "Output / 1M tokens"]);
  // What the model accepts and produces is stated on the row too, each with its own field state.
  assert.match(markup, /<dt>Context<\/dt><dd data-field-state="verified"[^>]*>.*?<\/dd><\/div><div><dt>Inputs<\/dt><dd data-field-state="verified" title="[^"]+">[^<]+<\/dd><\/div><div><dt>Native output<\/dt><dd data-field-state="verified" title="[^"]+">[^<]+<\/dd><\/div><div class="spec-rate">/);
  assert.ok(markup.includes(`>${long}</a>`));
  assert.ok(markup.includes('class="lineup-row-tagline" title="&lt;b&gt;Not markup&lt;/b&gt; &amp; a very long'));
  assert.ok(!markup.includes("<b>"));
  assert.ok(markup.includes('<ul class="lineup-list" aria-labelledby="t">'));
});

test("home cards: inputs, outputs and the two rates each have a row; the cards join into one sheet only when every lab has the same rows", () => {
  const full = lineupView(PROVIDER_LIST.map((p) => stored(p, CASES[p].today(), t1)), asOf)!;
  const markup = html(full);
  assert.ok(full.every((p) => p.flagship && hasBothRates(p.flagship.price)));
  assert.ok(markup.includes('<div class="frontier-cards frontier-sheet">'));
  for (const p of full) {
    const m = p.flagship!;
    const card = markup.slice(markup.indexOf(`<article class="frontier-card" data-model-id="${m.id}"`)).split("</article>")[0];
    const labels = [...card.matchAll(/<dt>([^<]+)<\/dt>/g)].map((x) => x[1]);
    assert.deepEqual(labels, ["Context", "Inputs", "Native output", "Input / 1M tokens", "Output / 1M tokens"], m.id);
    const cells = [...card.matchAll(/<dd data-field-state="([a-z]+)"[^>]*>([^<]*)/g)].map((x) => [x[1], x[2].replace(/&amp;/g, "&")]);
    assert.deepEqual(cells, [["verified", m.fields.context.text], ["verified", m.fields.inputs.text], ["verified", m.fields.outputs.text], ["verified", m.price.input], ["verified", m.price.output]], m.id);
    // The rates are the stated ones, never recomputed.
    assert.ok(m.price.text.startsWith(`${m.price.input} input / ${m.price.output} output`), m.id);
  }
  // One lab's price pending: its card keeps a single price row with the pending words, and the cards stay separate.
  const failed = { value: null, verifiedAt: null, sourceUrl: null, error: "Pricing section missing", failedAt: t1 };
  const partial = lineupView(PROVIDER_LIST.map((p) => { const l = stored(p, CASES[p].today(), t1); return p === "openai" ? { ...l, entries: l.entries.map((e) => (e.flagship ? { ...e, profile: { ...e.profile!, fields: { ...e.profile!.fields, pricing: failed } } } : e)) } : l; }), asOf)!;
  const partialMarkup = html(partial);
  assert.ok(partialMarkup.includes('<div class="frontier-cards">') && !partialMarkup.includes("frontier-sheet"));
  const pendingCard = partialMarkup.slice(partialMarkup.indexOf(`data-model-id="${partial.find((p) => p.provider === "openai")!.flagship!.id}" data-flagship="true"`)).split("</article>")[0];
  assert.ok(pendingCard.includes(`<div class="spec-rate-whole"><dt>Base API / 1M tokens</dt><dd data-field-state="pending">${PENDING_TEXT}</dd></div>`), pendingCard);
  assert.ok(!pendingCard.includes("$") && !pendingCard.includes("Pricing section missing"));
  // An unavailable lab also keeps the cards separate.
  assert.ok(!html(lineupView([stored("claude", CASES.claude.today(), t1)], asOf)!).includes("frontier-sheet"));
});

test("comparison: the standard price becomes two rate rows only when every model states both; states and differences are unchanged", () => {
  const view = lineupView(PROVIDER_LIST.map((p) => stored(p, CASES[p].today(), t1)), asOf)!;
  const flagships = view.map((p) => p.flagship!);
  const rows = comparisonRows(flagships), split = splitPriceRows(rows, flagships);
  assert.deepEqual(split.map((r) => r.label), ["Inputs", "Native output", "Context budget", "Maximum output", "Reasoning controls", "Input price", "Output price", "Pricing conditions", "API access", "Availability"]);
  assert.deepEqual(split.map((r) => r.group), ["Capability", "Capability", "Capability", "Capability", "Capability", "Cost", "Cost", "Cost", "Access", "Access"]);
  const input = split.find((r) => r.rate === "input")!, output = split.find((r) => r.rate === "output")!;
  assert.deepEqual(input.cells.map((c) => c.text), flagships.map((m) => m.price.input));
  assert.deepEqual(output.cells.map((c) => c.text), flagships.map((m) => m.price.output));
  assert.ok([...input.cells, ...output.cells].every((c, i) => c.state === "verified" && c.dated === flagships[i % flagships.length].price.dated));
  // The split rows differ exactly when the stated price differs, and every other row is the same object.
  const differing = (list: typeof rows) => differingRows(list).map((r) => r.label);
  assert.equal(differing(split).some((l) => l === "Input price" || l === "Output price"), differing(rows).includes("Standard price"));
  assert.deepEqual(differing(split).filter((l) => !/ price$/.test(l)), differing(rows).filter((l) => l !== "Standard price"));
  assert.ok(split.filter((r) => !r.rate).every((r) => rows.includes(r)));
  // The phone layout pairs the two rates only while both are shown. When one rate differs and the other does not,
  // "differences only" keeps exactly the differing one, and the pair is not brought back.
  assert.deepEqual(ratePair(split), { input, output });
  assert.equal(ratePair(rows), null);
  const sameInput = flagships.map((m) => ({ ...m, price: { ...m.price, input: "$2" } }));
  assert.ok(new Set(sameInput.map((m) => m.price.output)).size > 1, "the fixtures state different output rates");
  const onlyOutput = differingRows(splitPriceRows(comparisonRows(sameInput), sameInput));
  assert.deepEqual(onlyOutput.filter((r) => r.rate).map((r) => r.rate), ["output"]);
  assert.equal(ratePair(onlyOutput), null);
  const sameOutput = flagships.map((m) => ({ ...m, price: { ...m.price, output: "$10" } }));
  assert.ok(new Set(sameOutput.map((m) => m.price.input)).size > 1, "the fixtures state different input rates");
  const onlyInput = differingRows(splitPriceRows(comparisonRows(sameOutput), sameOutput));
  assert.deepEqual(onlyInput.filter((r) => r.rate).map((r) => r.rate), ["input"]);
  assert.equal(ratePair(onlyInput), null);
  // A kept price keeps its state and date on both figures.
  const kept = flagships.map((m, i) => (i === 0 ? { ...m, price: { ...m.price, state: "kept" as const, note: KEPT_NOTE } } : m));
  const keptSplit = splitPriceRows(comparisonRows(kept), kept);
  assert.deepEqual(keptSplit.filter((r) => r.rate).map((r) => [r.cells[0].state, r.cells[0].note, r.cells[1].state]), [["kept", KEPT_NOTE, "verified"], ["kept", KEPT_NOTE, "verified"]]);
  // One model without a verified or kept price: the single row stays, with the pending words, and nothing is invented.
  const pendingPrice = { ...flagships[1].price, state: "pending" as const, text: PENDING_TEXT, input: null, output: null, conditions: null, cardNote: null, dated: null, verifiedAt: null };
  const mixed = flagships.map((m, i) => (i === 1 ? { ...m, price: pendingPrice, fields: { ...m.fields, pricing: pendingPrice } } : m));
  const unsplit = splitPriceRows(comparisonRows(mixed), mixed);
  assert.deepEqual(unsplit.map((r) => r.label), rows.map((r) => r.label));
  assert.equal(unsplit.find((r) => r.label === "Standard price")!.cells[1].text, PENDING_TEXT);
  assert.deepEqual(splitPriceRows(comparisonRows([]), []).map((r) => r.label), rows.map((r) => r.label));
});

test("every lineup model, not only flagships, can be chosen on /compare and has a model page", () => {
  const lineups = PROVIDER_LIST.map((p) => stored(p, CASES[p].today(), t1));
  const view = lineupView(lineups, asOf)!;
  const others = view.flatMap((p) => p.others);
  assert.ok(others.length >= PROVIDER_LIST.length);
  for (const directory of [[], null]) {
    // An empty or unavailable catalog: the lineups alone still offer every listed model.
    const tracked = trackedModels(directory, view, []);
    for (const m of others) {
      const option = tracked.options.find((o) => o.id === m.id);
      assert.ok(option, m.id);
      assert.deepEqual([option!.name, option!.provider, option!.pick], [m.name, m.provider, false]);
    }
    const lower = others.map((m) => m.id).slice(0, 4);
    const chosen = selectTracked(tracked, lower.join(","));
    assert.deepEqual([chosen.selected.map((s) => s.id), chosen.unresolved], [lower, []]);
    // The compare page's specifications come from the same listed models.
    assert.deepEqual(lower.map((id) => tracked.listed.find((m) => m.id === id)?.flagship), lower.map(() => false));
  }
  // The model page: readProfile accepts the ID, and the page view of a listed lower tier is current, not archived.
  for (const lineup of lineups) {
    const entry = lineup.entries.find((e) => !e.flagship)!;
    assert.match(entry.model.id, MODEL_ID);
    const page = profileView({ provider: lineup.provider, modelId: entry.model.id, name: entry.model.name, model: entry.model, profile: entry.profile!, firstListedAt: t1, archived: false, flagship: false }, asOf);
    assert.deepEqual([page.id, page.flagship, page.archived, page.url], [entry.model.id, false, false, entry.model.url]);
    assert.equal(page.price.state, "verified", entry.model.id);
    const listedView = view.find((p) => p.provider === lineup.provider)!.others.find((m) => m.id === entry.model.id)!;
    assert.equal(page.price.text, listedView.price.text);
  }
});
