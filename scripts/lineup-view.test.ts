import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { Provider } from "@/lib/providers";
import { enrichFields } from "@/lib/lineup/merge";
import { ADAPTERS } from "@/lib/lineup/providers";
import type { LineupEntry, ModelPageData, ProviderLineup } from "@/lib/lineup/read";
import { buildLineup, confirmModels } from "@/lib/lineup/rules";
import { FIELD_NAMES, type DiscoveredModel, type FieldValues, type ProfileFields } from "@/lib/lineup/types";
import { KEPT_NOTE, PENDING_TEXT, comparisonRows, describe, differingRows, lineupModels, lineupView, profileView, taskGuidance, type ProviderView } from "@/lib/lineup/view";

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
    leak: (docs) => [{ ...docs, [`${GEMINI}models.md`]: once(docs[`${GEMINI}models.md`], '{% card-grid columns="3" %}\n', '{% card-grid columns="3" %}\nOur next model, [`gemini-7-krypton`](/docs/models/gemini-7-krypton), is coming soon.\n\n') }, "gemini-7-krypton"],
  },
};
const PROVIDER_LIST = Object.keys(CASES) as Provider[];

/** One provider's lineup as readLineup returns it. */
function stored(provider: Provider, docs: Docs, now: string, previous: Record<string, ProfileFields> = {}, edit?: (models: DiscoveredModel[]) => DiscoveredModel[]): ProviderLineup {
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
  return { provider, entries, discoveredAt: now, error: null };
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
    "Fable", "Opus", "Sonnet", "Haiku", "Zephyr", "Astra", "Sol", "Terra", "Luna", "Nova", "Carbon", "Neon", "Hydrogen", "Xenon"]);
  for (const provider of PROVIDER_LIST) {
    const c = CASES[provider];
    for (const docs of [c.today(), c.invented(c.today())]) for (const e of stored(provider, docs, t1).entries) { names.add(e.model.id); for (const word of e.model.name.split(/\s+/)) if (/^[A-Z][a-z]{2,}$/.test(word)) names.add(word); }
  }
  // Provider names may appear (labels, metadata); their model names, families and ID prefixes may not.
  for (const brand of ["Claude", "Gemini"]) names.delete(brand);
  const files = ["src/lib/lineup/view.ts", "src/components/lineup/field-text.tsx", "src/components/lineup/flagship-cards.tsx", "src/components/lineup/model-comparison.tsx", "src/components/lineup/source-note.tsx", "src/components/lineup/task-guide.tsx",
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
