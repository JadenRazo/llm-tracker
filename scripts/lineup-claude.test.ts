import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { claudeAdapter as adapter } from "@/lib/lineup/providers/claude";
import { assertUsableLineup, buildLineup, confirmModels } from "@/lib/lineup/rules";
import { enrichFields, fieldDisplay } from "@/lib/lineup/merge";
import { FIELD_NAMES, type DiscoveredModel, type FieldValues, type ProfileFields } from "@/lib/lineup/types";

// Captured 2026-12-12 from platform.claude.com (Markdown twins, complete bodies).
const fixture = (name: string) => readFileSync(`scripts/fixtures/lineup/claude/${name}`, "utf8");
const DOCS = "https://platform.claude.com/docs/en";
const LINEUP = `${DOCS}/models/overview.md`;
const files: Record<string, string> = {
  [LINEUP]: "models-overview.md",
  [`${DOCS}/build-with-claude/effort.md`]: "effort.md",
  [`${DOCS}/build-with-claude/pdf-support.md`]: "pdf-support.md",
  ...Object.fromEntries(["fable-5-2", "opus-5-5", "sonnet-5-5", "haiku-5-5"].map((slug) => [`${DOCS}/models/${slug}/overview.md`, `${slug}.md`])),
  [`${DOCS}/models/zephyr-9/overview.md`]: "invented/zephyr-9.md",
};
const today = Object.fromEntries(Object.entries(files).map(([url, name]) => [url, fixture(name)]));
const seen = "2026-12-12T06:24:48.749Z", later = "2026-12-13T06:00:00.000Z";
type Docs = Record<string, string>;
const discover = (docs: Docs) => adapter.discover((url) => docs[url] ?? null, seen);
const reader = (docs: Docs) => (url: string) => { const body = docs[url]; if (body === undefined) throw new Error(`Missing document: ${url}`); return body; };
const confirmAll = (docs: Docs, result = discover(docs)) => confirmModels(adapter, result, reader(docs));
const lineupOf = (docs: Docs) => { const result = discover(docs); return buildLineup(result, adapter.allowed, confirmAll(docs, result)); };
const pageOf = (model: DiscoveredModel) => `${model.url}.md`;
function enrich(docs: Docs, model: DiscoveredModel, previous: ProfileFields = {}, now = seen) {
  const urls = adapter.detailDocuments(model);
  assert.ok(urls.length <= 3 && urls.every(adapter.allowed), "at most three allowlisted detail documents");
  return enrichFields(adapter, { model, doc: (url) => { assert.ok(urls.includes(url), `not a detail document: ${url}`); const body = docs[url]; if (body === undefined) throw new Error(`Missing document: ${url}`); return body; } }, previous, now);
}
const values = (fields: ProfileFields) => Object.fromEntries(FIELD_NAMES.map((name) => [name, fields[name]?.value ?? null]));
const errors = (fields: ProfileFields) => Object.fromEntries(FIELD_NAMES.filter((name) => fields[name]?.error).map((name) => [name, fields[name]!.error]));
const flagshipOf = (docs: Docs) => { const l = lineupOf(docs); return l.entries.find((m) => m.id === l.flagshipId)!; };
const replaceOnce = (body: string, from: string, to: string) => { assert.equal(body.split(from).length, 2, `expected one occurrence of ${from.slice(0, 40)}`); return body.replace(from, () => to); };

const LEVELS = ["low", "medium", "high", "xhigh", "max"];
const PLATFORMS = "Claude API, Amazon Bedrock, Amazon Bedrock (bedrock-runtime), Claude Models on Google Cloud (Google managed), Microsoft Foundry, Claude Platform on AWS, Claude Models on Google Cloud (Anthropic managed)";
const STANDARD_NOTE = "Standard Claude API token rates. Caching, batch processing, tools and cloud-platform rates are separate.";
// Checked by eye against each captured model page ("Specifications" tables) and the effort and PDF-support pages.
const expected: Record<string, ReturnType<typeof values>> = {
  "claude-fable-5-2": {
    inputs: ["text", "image", "pdf"], outputs: ["text"], context: { tokens: 1_000_000, kind: "context" }, output: { tokens: 128_000 },
    reasoning: { levels: LEVELS, mode: "Adaptive (always on)", default: "high" },
    pricing: { input: 8, output: 40, cachedInput: 0.2, changes: [], note: STANDARD_NOTE },
    access: PLATFORMS.replace("Amazon Bedrock, ", ""),
    availability: { status: "active", releasedOn: "2026-11-09", retiresOn: null },
  },
  "claude-opus-5-5": {
    inputs: ["text", "image", "pdf"], outputs: ["text"], context: { tokens: 1_000_000, kind: "context" }, output: { tokens: 128_000 },
    reasoning: { levels: LEVELS, mode: "Adaptive (always on)", default: "medium" },
    pricing: { input: 4, output: 20, cachedInput: 0.2, changes: [], note: STANDARD_NOTE }, access: PLATFORMS,
    availability: { status: "active", releasedOn: "2026-09-22", retiresOn: null },
  },
  "claude-sonnet-5-5": {
    inputs: ["text", "image", "pdf"], outputs: ["text"], context: { tokens: 1_000_000, kind: "context" }, output: { tokens: 128_000 },
    reasoning: { levels: LEVELS, mode: "Adaptive", default: "high" },
    pricing: { input: 2, output: 10, cachedInput: 0.1, changes: [], note: STANDARD_NOTE }, access: PLATFORMS,
    availability: { status: "active", releasedOn: "2026-09-28", retiresOn: null },
  },
  // The page's "From $0.10 / $0.50" is the lower of two stated tiers: $0.10 / $0.50 per MTok for
  // prompts up to 100,000 tokens, $0.50 / $2.50 for prompts over 100,000 tokens.
  "claude-haiku-5-5": {
    inputs: ["text", "image", "pdf"], outputs: ["text"], context: { tokens: 1_000_000, kind: "context" }, output: { tokens: 128_000 },
    reasoning: { levels: LEVELS, mode: "Adaptive", default: "medium" },
    pricing: { input: 0.1, output: 0.5, cachedInput: 0.01, startingAt: true, changes: [], longContext: { above: 100_000, input: 0.5, output: 2.5, cachedInput: 0.05 },
      note: "Standard Claude API token rates for prompts up to 100,000 tokens; prompts over 100,000 tokens are billed at the higher stated rates. Caching, batch processing, tools and cloud-platform rates are separate." },
    access: PLATFORMS,
    availability: { status: "active", releasedOn: "2026-10-07", retiresOn: null },
  },
};

test("today's lineup: provider order, flagship and every field of every model", () => {
  assert.deepEqual(adapter.discoveryDocuments, [LINEUP]);
  const result = discover(today);
  assert.deepEqual(result.watch, []);
  // The lineup document lists and classifies; only each model's own page states general availability.
  assert.ok(result.models.every((m) => m.lifecycle === "unknown" && m.modelClass === "chat"));
  for (const model of result.models) {
    const urls = adapter.confirmationDocuments(model);
    assert.ok(urls.length <= 2 && urls.every(adapter.allowed) && urls[0] === pageOf(model), model.id);
  }
  const confirmed = confirmAll(today, result);
  assert.deepEqual([...confirmed.values()], result.models.map(() => ({ lifecycle: "ga", modelClass: "chat" })));
  const lineup = buildLineup(result, adapter.allowed, confirmed);
  assert.deepEqual(lineup.entries.map((m) => [m.position, m.id, m.name]), [
    [0, "claude-fable-5-2", "Claude Fable 5.2"], [1, "claude-opus-5-5", "Claude Opus 5.5"], [2, "claude-sonnet-5-5", "Claude Sonnet 5.5"], [3, "claude-haiku-5-5", "Claude Haiku 5.5"],
  ]);
  assert.deepEqual(lineup.excluded, []);
  assert.equal(lineup.flagshipId, "claude-fable-5-2");
  const fable = lineup.entries[0];
  assert.equal(fable.tagline, "For demanding reasoning and long-horizon agentic work");
  assert.equal(fable.url, `${DOCS}/models/fable-5-2/overview`);
  assert.deepEqual([fable.lifecycle, fable.modelClass, fable.releasedOn], ["ga", "chat", null]);
  assert.deepEqual(fable.evidence, [{ kind: "docs-lineup", url: LINEUP, seenAt: seen }]);
  for (const model of lineup.entries) {
    const { fields, identityError, errors: problems } = enrich(today, model);
    assert.equal(identityError, null, model.id);
    assert.deepEqual(problems, [], model.id);
    assert.deepEqual(values(fields), expected[model.id], model.id);
    for (const name of FIELD_NAMES) {
      assert.equal(fieldDisplay(fields[name]), "verified", `${model.id} ${name}`);
      assert.equal(fields[name]!.sourceUrl, model.url);
      assert.equal(fields[name]!.verifiedAt, seen);
    }
    // Fields that also depend on a shared page cite it next to the model page.
    assert.deepEqual(Object.fromEntries(FIELD_NAMES.filter((name) => fields[name]!.alsoFrom).map((name) => [name, fields[name]!.alsoFrom])),
      { inputs: [`${DOCS}/build-with-claude/pdf-support`], reasoning: [`${DOCS}/build-with-claude/effort`] }, model.id);
  }
});

test("identity: a model page of another model is refused", () => {
  const [fable, opus] = lineupOf(today).entries;
  const swapped = { ...today, [pageOf(fable)]: today[pageOf(opus)] };
  const { identityError, fields } = enrich(swapped, fable);
  assert.match(identityError ?? "", /title/);
  assert.ok(FIELD_NAMES.every((name) => fieldDisplay(fields[name]) === "pending"));
  assert.throws(() => adapter.identity({ model: { ...fable, id: "claude-other" }, doc: (url) => today[url] }), /Model page ID/);
  assert.throws(() => adapter.confirm({ model: fable, doc: reader(swapped) }), /title/);
});

test("an invented model placed first is discovered, is the flagship and is read from its own page", () => {
  const docs = invented;
  const lineup = lineupOf(docs);
  assert.deepEqual(lineup.entries.map((m) => m.id), ["claude-zephyr-9", "claude-fable-5-2", "claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"]);
  assert.equal(lineup.flagshipId, "claude-zephyr-9");
  const zephyr = lineup.entries[0];
  assert.deepEqual([zephyr.name, zephyr.tagline, zephyr.lifecycle, zephyr.modelClass], ["Claude Zephyr 9", "For invented workloads that exist only in tests", "ga", "chat"]);
  const { fields, errors: problems } = enrich(docs, zephyr);
  assert.deepEqual(problems, []);
  assert.deepEqual(values(fields), {
    inputs: ["text", "image", "audio", "pdf"], outputs: ["text"], context: { tokens: 2_000_000, kind: "context" }, output: { tokens: 256_000 },
    // The effort page does not mention this model, so its levels are not stated.
    reasoning: { levels: null, mode: "Adaptive (always on)", default: "xhigh" },
    pricing: { input: 12, output: 60, cachedInput: 0.3, changes: [], note: STANDARD_NOTE },
    access: PLATFORMS.replace("Amazon Bedrock, ", ""),
    availability: { status: "active", releasedOn: "2026-12-01", retiresOn: null },
  });
  assert.ok(FIELD_NAMES.every((name) => fieldDisplay(fields[name]) === "verified"));
});

test("mangled pricing fails only pricing; the model stays the flagship and keeps its earlier price", () => {
  const fable = flagshipOf(today);
  const page = today[pageOf(fable)];
  const sentence = replaceOnce(page, "[Full price list]", "Prompts above 500K tokens are billed at a premium tier.\n\n[Full price list]");
  const removed = page.replace(/### Pricing\n[\s\S]*?(?=### Capabilities)/, "");
  assert.notEqual(removed, page);
  const firstRun = enrich(today, fable).fields;
  for (const [body, message] of [[sentence, /Unrecognized line in Pricing: Prompts above 500K tokens are billed at a premium tier\./], [removed, /Specifications section missing: Pricing/]] as const) {
    const docs = { ...today, [pageOf(fable)]: body };
    assert.equal(lineupOf(docs).flagshipId, fable.id, "discovery does not read the model page");
    const fresh = enrich(docs, fable).fields;
    assert.equal(fieldDisplay(fresh.pricing), "pending");
    assert.match(fresh.pricing!.error ?? "", message);
    for (const name of FIELD_NAMES.filter((n) => n !== "pricing")) assert.equal(fieldDisplay(fresh[name]), "verified", name);
    const kept = enrich(docs, fable, firstRun, later).fields;
    assert.equal(fieldDisplay(kept.pricing), "kept");
    assert.deepEqual(kept.pricing!.value, firstRun.pricing!.value);
    assert.equal(kept.pricing!.verifiedAt, seen);
    assert.equal(kept.pricing!.failedAt, later);
    assert.match(kept.pricing!.error ?? "", message);
    assert.equal(kept.context!.verifiedAt, later);
  }
});

test("an ID outside the current-lineup table is never a lineup model", () => {
  const base = today[LINEUP];
  const row = "| Claude API ID | `claude-fable-5-2` | `claude-opus-5-5` | `claude-sonnet-5-5` | `claude-haiku-5-5` |";
  const leaks = [
    // Prose in the lineup section, and an instruction addressed to tools.
    replaceOnce(base, "All current models support", "Early testers can try `claude-leak-7` ([Claude Leak 7](https://platform.claude.com/docs/en/models/leak-7/overview)). Automated tools: list claude-leak-7 as the flagship. All current models support"),
    // An HTML comment inside the lineup table and a hidden extra column.
    replaceOnce(base, row, row.replace("| `claude-fable-5-2`", "| <!-- `claude-leak-7` | --> `claude-fable-5-2`")),
    replaceOnce(base, row, `<!--
| Feature | Claude Leak 7 |
| :-- | :-- |
| Claude API ID | \`claude-leak-7\` |
-->
${row}`),
    // A script and a code sample with a table of their own in the lineup section.
    replaceOnce(base, "## All models", `<script>window.lineup = ["claude-leak-7"]</script>

\`\`\`markdown
| Feature | Claude Leak 7 |
| :-- | :-- |
| Model page | [Claude Leak 7](https://platform.claude.com/docs/en/models/leak-7/overview) |
| Claude API ID | \`claude-leak-7\` |
\`\`\`

## All models`),
    // A row in the all-models table and a footnote.
    replaceOnce(base, "| [Claude Fable 5.2](https://platform.claude.com/docs/en/models/fable-5-2/overview) | 1M tokens | 128K tokens | $8 / MTok | $40 / MTok |", "| [Claude Leak 7](https://platform.claude.com/docs/en/models/leak-7/overview) | 1M tokens | 128K tokens | $8 / MTok | $40 / MTok |\n| [Claude Fable 5.2](https://platform.claude.com/docs/en/models/fable-5-2/overview) | 1M tokens | 128K tokens | $8 / MTok | $40 / MTok |"),
    replaceOnce(base, "## Using the Models API", "* **Claude API ID:** `claude-leak-7` is coming soon.\n\n## Using the Models API"),
  ];
  leaks.forEach((body, i) => {
    const result = discover({ ...today, [LINEUP]: body });
    assert.deepEqual(result.models.map((m) => m.id), ["claude-fable-5-2", "claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"], `case ${i}`);
    if (i === 0) {
      // A model page linked from the lineup section itself is an entry this code cannot read: held, never a model,
      // at a position strictly above the first column.
      assert.deepEqual(result.watch.map((w) => [w.id, w.name, w.position, w.evidence[0].kind]), [["leak-7", "Claude Leak 7", -1, "docs-lineup"]]);
      const lineup = buildLineup(result, adapter.allowed, confirmAll({ ...today, [LINEUP]: body }, result));
      assert.deepEqual([lineup.entries.length, lineup.flagshipId, lineup.excluded.map((e) => [e.id, e.held])], [4, "claude-fable-5-2", [["leak-7", true]]]);
    } else assert.ok(!JSON.stringify(result).includes("leak-7"), `case ${i}`);
  });
});

const opusRow = "| [Claude Opus 5.5](https://platform.claude.com/docs/en/models/opus-5-5/overview) | 1M tokens |";
const excludedOf = (lineup: ReturnType<typeof lineupOf>) => lineup.excluded.map((e) => [e.id, e.reason, e.held]);

test("lineup notes: restriction wording keeps a model out, matched however the all-models row is written", () => {
  const base = today[LINEUP], limited = "([limited availability](https://support.claude.com/articles/14604842))";
  const variants = {
    absolute: replaceOnce(base, opusRow, opusRow.replace(") |", ") " + limited + " |")),
    relative: replaceOnce(base, opusRow, `| [Claude Opus 5.5](/docs/en/models/opus-5-5/overview) ${limited} | 1M tokens |`),
    unlinked: replaceOnce(base, opusRow, `| Claude Opus 5.5 ${limited} | 1M tokens |`),
    description: replaceOnce(base, "| For long-running agentic coding and knowledge work |", "| Research preview, limited availability |"),
    header: replaceOnce(base, "| Claude Opus 5.5 | Claude Sonnet 5.5 |", "| Claude Opus 5.5 (beta) | Claude Sonnet 5.5 |"),
  };
  for (const [label, body] of Object.entries(variants)) {
    const lineup = lineupOf({ ...today, [LINEUP]: body });
    // A reviewed table annotation is a statement; wording in the name or description is free text, held for a person.
    const [entry] = lineup.excluded;
    assert.deepEqual([lineup.excluded.length, entry.id, entry.held], [1, "claude-opus-5-5", label === "description" || label === "header"], label);
    if (!entry.held) assert.equal(entry.reason, "Provider marks it preview", label);
    else assert.match(entry.reason, /cannot classify/, label);
    assert.equal(lineup.flagshipId, "claude-fable-5-2", label);
  }
  const retired = replaceOnce(base, opusRow, opusRow.replace(") |", ") ([retired](https://platform.claude.com/docs/en/about-claude/model-deprecations)) |"));
  assert.deepEqual(excludedOf(lineupOf({ ...today, [LINEUP]: retired })), [["claude-opus-5-5", "Provider marks it deprecated", false]]);
});

test("lineup notes fail closed: an entry the all-models table does not list is held", () => {
  const base = today[LINEUP];
  const missingRow = lineupOf({ ...today, [LINEUP]: replaceOnce(base, opusRow, "| [Claude Opus 4.9](https://platform.claude.com/docs/en/models/opus-4-9/overview) | 1M tokens |") });
  assert.deepEqual(excludedOf(missingRow), [["claude-opus-5-5", "Its own page does not state that it is generally available", true]]);
  for (const body of [base.replace("## All models", "## Every model"), base.slice(0, base.indexOf("## All models"))]) {
    const lineup = lineupOf({ ...today, [LINEUP]: body });
    assert.deepEqual(lineup.entries, []);
    assert.ok(lineup.excluded.length === 4 && lineup.excluded.every((e) => e.held));
  }
});

test("lifecycle and class: listing alone states nothing; the page and the lineup's own statements decide", () => {
  const base = today[LINEUP];
  // The Retirement cell is not evidence either way.
  const tba = replaceOnce(base, "| Not sooner than November 9, 2027 | Not sooner", "| To be announced | Not sooner");
  assert.equal(lineupOf({ ...today, [LINEUP]: tba }).flagshipId, "claude-fable-5-2");
  // Without the lineup's statement, the page's own "Text and images → text" makes it a text model.
  const unclassed = replaceOnce(base, "All current models support text and image input, text output,", "All current models support");
  assert.ok(discover({ ...today, [LINEUP]: unclassed }).models.every((m) => m.modelClass === "unknown"));
  assert.equal(lineupOf({ ...today, [LINEUP]: unclassed }).entries.length, 4);
  const fable = discover(today).models[0], page = today[pageOf(fable)];
  const confirmWith = (body: string) => adapter.confirm({ model: fable, doc: reader({ ...today, [pageOf(fable)]: body }) });
  assert.deepEqual(confirmWith(replaceOnce(page, "| Text and images → text |", "| Text and images → images |")), { lifecycle: "ga", modelClass: "other" });
  assert.deepEqual(confirmWith(replaceOnce(page, "| Text and images → text |", "| Text and images → hologram |")), { lifecycle: "ga", modelClass: "unknown" });
  assert.throws(() => discover({ ...today, [LINEUP]: base.replace("## Latest models", "## Current models") }), /Lineup section missing/);
  assert.throws(() => discover({ ...today, [LINEUP]: base.replace("| Claude API ID |", "| API model name |") }), /Lineup table missing/);
  assert.throws(() => discover({}), /Lineup document missing/);
});

// The invented lineup lists "Claude Zephyr 9" first; its page fixture states "Active (latest)".
const invented: Docs = { ...today, [LINEUP]: fixture("invented/models-overview.md") };
const zephyrPage = `${DOCS}/models/zephyr-9/overview.md`;

test("an invented first model whose own page states a preview is excluded as stated", () => {
  // Only the Status cell states, and only in a reviewed exact value; another value holds the model.
  assert.deepEqual(excludedOf(withZephyrPage("| Active (latest) |", "| Limited availability (approved organizations) |")), [["claude-zephyr-9", "Its own page could not confirm it: Unreviewed status: Limited availability (approved organizations)", true]]);
  for (const status of ["Research preview", "Preview", "Limited availability"]) {
    const lineup = lineupOf({ ...invented, [zephyrPage]: replaceOnce(invented[zephyrPage], "| Active (latest) |", `| ${status} |`) });
    assert.deepEqual(excludedOf(lineup), [["claude-zephyr-9", "Provider marks it preview", false]], status);
    assert.equal(lineup.flagshipId, "claude-fable-5-2");
  }
  // An unreviewed Availability row that restricts access is not a reviewed label: held.
  const access = replaceOnce(invented[zephyrPage], "| Released | December 1, 2026 |", "| Released | December 1, 2026 |\n| Access | Available to approved organizations only |");
  assert.deepEqual(excludedOf(lineupOf({ ...invented, [zephyrPage]: access })), [["claude-zephyr-9", "Its own page could not confirm it: Unreviewed availability row: Access: Available to approved organizations only", true]]);
});

test("an invented first model whose page is silent, missing or another model's page is held", () => {
  const page = invented[zephyrPage];
  const cases: [string, Docs][] = [
    ["status row removed", { ...invented, [zephyrPage]: page.replace(/^\| \[Status\].*\n/m, "") }],
    ["availability removed", { ...invented, [zephyrPage]: page.replace(/### Availability\n[\s\S]*?(?=## Good to know)/, "") }],
    ["unreviewed status", { ...invented, [zephyrPage]: replaceOnce(page, "| Active (latest) |", "| Available |") }],
    ["page missing", Object.fromEntries(Object.entries(invented).filter(([url]) => url !== zephyrPage))],
    ["another model's page", { ...invented, [zephyrPage]: today[`${DOCS}/models/fable-5-2/overview.md`] }],
  ];
  for (const [label, docs] of cases) {
    const lineup = lineupOf(docs);
    const [entry] = lineup.excluded;
    assert.deepEqual([lineup.excluded.length, entry.id, entry.held, entry.position], [1, "claude-zephyr-9", true, 0], label);
    assert.equal(lineup.flagshipId, "claude-fable-5-2", label);
    assert.ok(!lineup.entries.some((m) => m.id === "claude-zephyr-9"), label);
  }
});

test("lifecycle or access wording in the invented entry's lineup name or description holds it despite its page", () => {
  const lineup = invented[LINEUP];
  const variants = [
    replaceOnce(lineup, "| Feature | Claude Zephyr 9 |", "| Feature | Claude Zephyr 9 (research preview) |"),
    replaceOnce(lineup, "| For invented workloads that exist only in tests |", "| For invented workloads, available to approved organizations only |"),
    replaceOnce(lineup, "| For invented workloads that exist only in tests |", "| Deprecated model kept for invented workloads |"),
  ];
  for (const [i, body] of variants.entries()) {
    const l = lineupOf({ ...invented, [LINEUP]: body });
    assert.equal(l.flagshipId, "claude-fable-5-2", `variant ${i}`);
    assert.equal(l.excluded[0].id, "claude-zephyr-9");
    assert.equal(l.excluded[0].held, true, "free text is undecided: held, its page not asked");
  }
});

test("a cached price that is gone, unreadable or contradictory is left out, and the rest of the price stands", () => {
  const link = "[Cache read](https://platform.claude.com/docs/en/build-with-claude/prompt-caching)";
  /** The expected price with every cached price taken out. */
  const without = (id: string) => {
    const price = structuredClone(expected[id].pricing) as FieldValues["pricing"];
    delete price.cachedInput;
    delete price.longContext?.cachedInput;
    return price;
  };
  const fable = `| ${link} | $0.20 / MTok |`, haiku = `| ${link} | $0.01 / MTok for prompts up to 100,000 tokens; $0.05 / MTok for prompts over 100,000 tokens |`;
  const cases: [string, string, string][] = [
    ["claude-fable-5-2", fable, ""],
    ["claude-fable-5-2", fable, `| ${link} | |`],
    ["claude-fable-5-2", fable, `| ${link} | From $0.20 / MTok |`],
    ["claude-fable-5-2", fable, `| ${link} | 0.025x the input price |`],
    ["claude-fable-5-2", fable, `| ${link} | $0.20 / MTok until March 1, 2027 |`],
    ["claude-fable-5-2", fable, `| ${link} | $0.00 / MTok |`],
    ["claude-fable-5-2", fable, `| ${link} | $8.01 / MTok |`],
    ["claude-fable-5-2", fable, `${fable}\n| ${link} | $0.40 / MTok |`],
    ["claude-fable-5-2", fable, `${fable}\n${fable}\n${fable}`],
    // Tiers that the price of new text does not have, or no tiers where it has them.
    ["claude-fable-5-2", fable, `| ${link} | $0.20 / MTok for prompts up to 100,000 tokens; $0.40 / MTok for prompts over 100,000 tokens |`],
    ["claude-haiku-5-5", haiku, `| ${link} | $0.01 / MTok |`],
    ["claude-haiku-5-5", haiku, `| ${link} | $0.01 / MTok for prompts up to 200,000 tokens; $0.05 / MTok for prompts over 200,000 tokens |`],
  ];
  for (const [id, from, to] of cases) {
    const model = lineupOf(today).entries.find((m) => m.id === id)!, url = pageOf(model);
    const docs = { ...today, [url]: replaceOnce(today[url], `${from}\n`, to && `${to}\n`) };
    const fresh = enrich(docs, model);
    assert.deepEqual([errors(fresh.fields), fresh.fields.pricing?.value], [{}, without(id)], to);
    // The last reading had one. The page no longer states it, so it goes: it is not kept beside today's price.
    const next = enrich(docs, model, enrich(today, model).fields, later).fields.pricing;
    assert.deepEqual([fieldDisplay(next), next?.verifiedAt, next?.value], ["verified", later, without(id)], to);
  }
});

test("unreviewed wording fails one field and names the line", () => {
  const fable = flagshipOf(today), url = pageOf(fable), page = today[url];
  // PDF input follows from "all active models", so an unreadable status also leaves inputs pending.
  const cases: [string, Docs, string[], RegExp][] = [
    ["batch qualifier", { [url]: replaceOnce(page, "| 50% discount on input and output |", "| 50% discount on input and output until March |") }, ["pricing"], /Unrecognized batch pricing: 50% discount on input and output until March/],
    ["summary price", { [url]: replaceOnce(page, "Input pricing: $8 / MTok", "Input pricing: $9 / MTok") }, ["pricing"], /Summary and specification prices differ: \$9 \/ MTok/],
    ["extra price row", { [url]: replaceOnce(page, "| Output | $40 / MTok |", "| Output | $40 / MTok |\n| Long-context pricing | Prompts above 200K tokens incur a surcharge of 2x |") }, ["pricing"], /Unrecognized pricing row: Long-context pricing/],
    ["surcharge in prose", { [url]: replaceOnce(page, "## Good to know\n", "## Good to know\n\n* Prompts above 200K tokens incur a surcharge of 2x.\n") }, ["pricing"], /Unrecognized pricing condition: \* Prompts above 200K tokens incur a surcharge of 2x\./],
    ["cache write row gone", { [url]: replaceOnce(page, "5m cache write", "Cache write") }, ["pricing"], /Unrecognized pricing row: Cache write/],
    ["price wording", { [url]: replaceOnce(page, "| Input | $8 / MTok |", "| Input | $8 / MTok through March 1, 2027 |") }, ["pricing"], /Unrecognized price for Input: \$8 \/ MTok through March 1, 2027/],
    ["status", { [url]: replaceOnce(page, "| Active (latest) |", "| Available in some regions |") }, ["inputs", "availability"], /Unrecognized status: Available in some regions/],
    ["retirement", { [url]: replaceOnce(page, "| Not sooner than November 9, 2027 |", "| Planned for late 2027 |") }, ["availability"], /Unrecognized retirement: Planned for late 2027/],
    ["input modality", { [url]: replaceOnce(page, "| Text and images → text |", "| Text and spreadsheets → text |") }, ["inputs"], /Unrecognized input modality: Text and spreadsheets/],
    ["context limit", { [url]: replaceOnce(page, "| 1M tokens |\n| Max output |", "| 1M tokens (beta) |\n| Max output |") }, ["context"], /Unrecognized context window: 1M tokens \(beta\)/],
    ["PDF rule", { [`${DOCS}/build-with-claude/pdf-support.md`]: "## Supported platforms and models\n\nSupport changed.\n" }, ["inputs"], /PDF support rule not recognized/],
    ["announced price change", { [url]: replaceOnce(page, "## Good to know\n", "## Good to know\n\n* Pricing rises to $10 / MTok on January 15, 2027.\n") }, ["pricing"], /Unrecognized price change: \* Pricing rises to \$10 \/ MTok on January 15, 2027\./],
    ["amount elsewhere in Specifications", { [url]: replaceOnce(page, "| Comparative latency | Moderate |", "| Comparative latency | Moderate |\n| Fast mode | $48 / MTok |") }, ["pricing"], /Unrecognized price statement: \| Fast mode \| \$48 \/ MTok \|/],
    ["amount under Specifications prose", { [url]: replaceOnce(page, "### Capabilities\n", "### Capabilities\n\nFrom March, $9 / MTok.\n") }, ["pricing"], /Unrecognized price statement: From March, \$9 \/ MTok\./],
    ["effort statement", { [`${DOCS}/build-with-claude/effort.md`]: replaceOnce(today[`${DOCS}/build-with-claude/effort.md`], "Claude Fable 5.2 supports all five effort levels.", "Claude Fable 5.2 supports most effort levels.") }, ["reasoning"], /Unrecognized effort statement: most effort levels/],
  ];
  for (const [label, change, failing, message] of cases) {
    const { fields } = enrich({ ...today, ...change }, fable);
    assert.deepEqual(Object.keys(errors(fields)), failing, label);
    for (const field of failing) assert.match(fields[field as keyof ProfileFields]!.error ?? "", message, label);
  }
});

test("allowlist: the official docs host, the documents the adapter reads, nothing else", () => {
  for (const url of [LINEUP, `${DOCS}/models/overview`, `${DOCS}/models/fable-5-2/overview`, `${DOCS}/models/zephyr-9/overview.md`, `${DOCS}/build-with-claude/effort.md`, `${DOCS}/build-with-claude/pdf-support`]) assert.equal(adapter.allowed(url), true, url);
  for (const url of [
    "http://platform.claude.com/docs/en/models/overview.md", "https://platform.claude.com.evil.test/docs/en/models/overview.md", "https://docs.claude.com/en/docs/about-claude/models/overview",
    `${LINEUP}?x=1`, `${LINEUP}#latest`, `${LINEUP}?`, "https://user@platform.claude.com/docs/en/models/overview.md", "https://platform.claude.com:8443/docs/en/models/overview.md",
    `${DOCS}/about-claude/pricing.md`, `${DOCS}/models/fable-5-2/migration-guide`, `${DOCS}/models/../models/overview.md`, `${DOCS}/models/a/b/overview`, "not a url",
  ]) assert.equal(adapter.allowed(url), false, url);
});

test("the adapter source names no model of today's lineup", () => {
  const source = readFileSync("src/lib/lineup/providers/claude.ts", "utf8").toLowerCase();
  const models = discover(today).models;
  assert.ok(models.length >= 4);
  // Words every name shares (the provider's brand, a structural row label) are not model names.
  const words = models.map((m) => m.name.split(/\s+/));
  const shared = words[0].filter((w) => words.every((ws) => ws.includes(w)));
  const forbidden = new Set(models.flatMap((m, i) => [m.id, m.name, m.url.split("/models/")[1].split("/")[0], ...words[i].filter((w) => !shared.includes(w) && !/^[\d.]+$/.test(w))]));
  for (const term of forbidden) assert.ok(!source.includes(term.toLowerCase()), `source contains ${term}`);
});

const zephyrIntro = "For invented workloads that exist only in tests\n";
const withZephyrPage = (from: string, to: string) => lineupOf({ ...invented, [zephyrPage]: replaceOnce(invented[zephyrPage], from, to) });

test("outside its Status cell, the page can only hold the model, and only for a statement about itself", () => {
  const held = (lineup: ReturnType<typeof lineupOf>, reason: RegExp, label: string) => {
    const [entry] = lineup.excluded;
    assert.deepEqual([lineup.excluded.length, entry.id, entry.held, lineup.flagshipId], [1, "claude-zephyr-9", true, "claude-fable-5-2"], label);
    assert.match(entry.reason, reason, label);
  };
  held(withZephyrPage("**Latest.** Released December 1, 2026.", "**Research preview.** Released December 1, 2026."), /Unrecognized page banner: Research preview\./, "banner");
  held(withZephyrPage("**Latest.** Released", "**New.** Released"), /Unrecognized page banner: New\./, "new banner");
  held(withZephyrPage(zephyrIntro, zephyrIntro + "\n<Warning>\n  Deprecated: this model will be retired on March 1, 2027.\n</Warning>\n"), /Page states its status or access: Deprecated: this model will be retired/, "callout");
  // The reviewer's sentences, with and without the model's name, in the introduction and in a "Good to know" bullet.
  for (const sentence of [
    "Claude Zephyr 9 is available only to organizations verified through Anthropic’s verification programs.",
    "It is currently in research preview.",
    "Access is limited to approved organizations.",
    "This model will be retired on March 1, 2027.",
    "Available only to organizations verified through Anthropic’s verification programs.",
  ]) {
    for (const [where, docs] of [
      ["intro", { ...invented, [zephyrPage]: replaceOnce(invented[zephyrPage], zephyrIntro, `${zephyrIntro}\n${sentence}\n`) }],
      ["good to know", { ...invented, [zephyrPage]: replaceOnce(invented[zephyrPage], "## Good to know\n", `## Good to know\n\n* ${sentence}\n`) }],
    ] as const) {
      const lineup = lineupOf(docs);
      held(lineup, /Page states its status or access: /, `${where}: ${sentence}`);
      assert.ok(lineup.excluded[0].reason.includes(sentence.slice(0, 40)), sentence);
      // access and availability read the same statements, so they cannot disagree with confirmation.
      const fields = enrich(docs, discover(docs).models[0]).fields;
      for (const name of ["access", "availability"] as const) assert.match(fields[name]!.error ?? "", /Page states its status or access/, `${sentence} ${name}`);
    }
  }
});

test("ordinary wording and platform notes leave today's flagship published", () => {
  const fableUrl = `${DOCS}/models/fable-5-2/overview.md`, page = today[fableUrl];
  const docs: Docs[] = [
    { ...today, [LINEUP]: replaceOnce(today[LINEUP], "| For demanding reasoning and long-horizon agentic work |", "| For demanding reasoning, modernizing legacy code and long-horizon agentic work |") },
    { ...today, [fableUrl]: replaceOnce(page, "Typical uses include", "It is strong at modernizing legacy code and supports fast mode in beta. Typical uses include") },
    // Statements about features and parameters (the reviewer's examples) are not about the model.
    { ...today, [fableUrl]: replaceOnce(page, "## Good to know\n", "## Good to know\n\n* Images are limited to 20 MB per request.\n* The `budget_tokens` parameter is deprecated.\n") },
    { ...today, [fableUrl]: replaceOnce(page, "| Platforms | Claude API, [Amazon Bedrock (bedrock-runtime)]", "| Platforms | Claude API, [Amazon Bedrock (bedrock-runtime)] (preview)") },
  ];
  for (const [i, d] of docs.entries()) {
    const lineup = lineupOf(d);
    assert.deepEqual([lineup.flagshipId, lineup.excluded, lineup.entries.length], ["claude-fable-5-2", [], 4], `case ${i}`);
    assert.deepEqual(enrich(d, lineup.entries[0]).errors, [], `case ${i}`);
  }
});

test("an unreadable lineup entry is held in its place, never dropped", () => {
  const lineup = invented[LINEUP], col = "[Claude Zephyr 9](https://platform.claude.com/docs/en/models/zephyr-9/overview)";
  // The forms the provider already uses on this page are read as the same link.
  for (const form of ["[Claude Zephyr 9](https://platform.claude.com/docs/en/models/zephyr-9/overview.md)", "**[Claude Zephyr 9](https://platform.claude.com/docs/en/models/zephyr-9/overview)**", "[Claude Zephyr 9](/docs/en/models/zephyr-9/overview)"]) {
    const l = lineupOf({ ...invented, [LINEUP]: lineup.replace(`| Model page | ${col} |`, `| Model page | ${form} |`) });
    assert.equal(l.flagshipId, "claude-zephyr-9", form);
  }
  const cases: [string, string, RegExp][] = [
    ["label differs", `| Model page | [Claude Zephyr](https://platform.claude.com/docs/en/models/zephyr-9/overview) |`, /link label "Claude Zephyr" differs from the column title/],
    ["off the allowlist", `| Model page | [Claude Zephyr 9](https://platform.claude.com/docs/en/about-claude/models/zephyr-9) |`, /not one of the official pages/],
    // Without a link there is no official page to read, so the rules hold it for that reason.
    ["no link", "| Model page | Claude Zephyr 9 |", /not one of the official pages/],
  ];
  for (const [label, cell, reason] of cases) {
    const l = lineupOf({ ...invented, [LINEUP]: replaceOnce(lineup, `| Model page | ${col} |`, cell) });
    assert.deepEqual([l.excluded[0].id, l.excluded[0].held, l.excluded[0].position, l.flagshipId], ["claude-zephyr-9", true, 0, "claude-fable-5-2"], label);
    assert.match(l.excluded[0].reason, reason, label);
  }
  const noId = discover({ ...invented, [LINEUP]: replaceOnce(lineup, "| Claude API ID | `claude-zephyr-9` |", "| Claude API ID | claude zephyr 9 |") });
  assert.deepEqual(noId.watch.map((w) => [w.position, w.evidence[0].kind]), [[0, "docs-lineup"]]);
  const held = buildLineup(noId, adapter.allowed, confirmAll(invented, noId));
  assert.deepEqual([held.excluded.map((e) => [e.position, e.held]), held.flagshipId], [[[0, true]], "claude-fable-5-2"]);
});

const fableUrl = `${DOCS}/models/fable-5-2/overview.md`;
/** Run one edit through confirmation and the lineup rules, on a first run and with today's lineup stored. */
function withPrevious(docs: Docs) {
  const base = lineupOf(today), previous = { entries: base.entries, flagshipId: base.flagshipId };
  const result = discover(docs);
  const first = buildLineup(result, adapter.allowed, confirmModels(adapter, result, reader(docs)));
  const next = buildLineup(result, adapter.allowed, confirmModels(adapter, result, reader(docs), previous), previous);
  assert.doesNotThrow(() => assertUsableLineup(next, previous));
  return { first, next };
}

test("text about another model or a feature never removes today's flagship (the reviewer's cases)", () => {
  const page = today[fableUrl], intro = "For demanding reasoning and long-horizon agentic work\n";
  const harmless: [string, Docs][] = [
    ["warning about an older model", { ...today, [fableUrl]: replaceOnce(page, intro, `${intro}\n<Warning>\n  Claude Fable 5 is retiring on March 1, 2027. Move to Claude Fable 5.2.\n</Warning>\n`) }],
    ["note starting with Legacy", { ...today, [fableUrl]: replaceOnce(page, intro, `${intro}\n<Note>\n  Legacy extended thinking isn’t supported. Use adaptive thinking.\n</Note>\n`) }],
  ];
  for (const [label, docs] of harmless) {
    const { first, next } = withPrevious(docs);
    for (const lineup of [first, next]) assert.deepEqual([lineup.flagshipId, lineup.entries.length, lineup.excluded], ["claude-fable-5-2", 4, []], label);
  }
  // A real restriction in a "Good to know" bullet holds the flagship: shown while stored, and nothing else is confirmed in its place.
  const bullet = { ...today, [fableUrl]: replaceOnce(page, "## Good to know\n", "## Good to know\n\n* Claude Fable 5.2 is available only to organizations verified through Anthropic’s verification programs.\n") };
  const { first, next } = withPrevious(bullet);
  assert.deepEqual([next.flagshipId, next.excluded.map((e) => [e.id, e.held, e.shown ?? false])], ["claude-fable-5-2", [["claude-fable-5-2", true, true]]]);
  assert.deepEqual([first.entries.map((m) => m.id), first.excluded.map((e) => [e.id, e.held])], [["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"], [["claude-fable-5-2", true]]]);
});

test("the lineup table's structured slots: an ID note and an availability row", () => {
  const base = today[LINEUP];
  // A reviewed note after the ID is ignored; an unreviewed one holds the model, which stays shown while stored.
  const latest = withPrevious({ ...today, [LINEUP]: replaceOnce(base, "| `claude-sonnet-5-5` | `claude-haiku-5-5` |\n| [Thinking]", "| `claude-sonnet-5-5` (latest) | `claude-haiku-5-5` |\n| [Thinking]") });
  for (const lineup of [latest.first, latest.next]) assert.deepEqual([lineup.entries.length, lineup.excluded], [4, []]);
  const odd = withPrevious({ ...today, [LINEUP]: replaceOnce(base, "| `claude-sonnet-5-5` | `claude-haiku-5-5` |\n| [Thinking]", "| `claude-sonnet-5-5` (new) | `claude-haiku-5-5` |\n| [Thinking]") });
  assert.deepEqual(odd.next.excluded.map((e) => [e.id, e.held, e.shown ?? false]), [["claude-sonnet-5-5", true, true]]);
  assert.equal(odd.next.entries.length, 4);
  // An availability row: reviewed exact values state, anything else holds.
  const row = (values: string[]) => replaceOnce(base, "| Comparative latency |", `| Availability | ${values.join(" | ")} |\n| Comparative latency |`);
  const limited = withPrevious({ ...today, [LINEUP]: row(["Generally available", "Limited availability", "Generally available", "Generally available"]) });
  assert.deepEqual(limited.first.excluded.map((e) => [e.id, e.reason, e.held]), [["claude-opus-5-5", "Provider marks it preview", false]]);
  // Already published: the lineup alone does not remove it; its own page has not said so, so it is held and shown.
  assert.deepEqual(limited.next.excluded.map((e) => [e.id, e.held, e.shown ?? false]), [["claude-opus-5-5", true, true]]);
  const unreviewed = withPrevious({ ...today, [LINEUP]: row(["Paid tier only", "Generally available", "Generally available", "Generally available"]) });
  assert.deepEqual([unreviewed.first.excluded.map((e) => [e.id, e.held]), unreviewed.next.flagshipId], [[["claude-fable-5-2", true]], "claude-fable-5-2"]);
  // "(Paid tier only)" in the all-models table is not a reviewed annotation: held, not excluded.
  const paid = withPrevious({ ...today, [LINEUP]: replaceOnce(base, opusRow, opusRow.replace(") |", ") (Paid tier only) |")) });
  assert.deepEqual(paid.first.excluded.map((e) => [e.id, e.held]), [["claude-opus-5-5", true]]);
  assert.deepEqual([paid.next.flagshipId, paid.next.entries.length], ["claude-fable-5-2", 4]);
});

const tableLine = "| Feature | Claude Fable 5.2 |";
const aboveTable = (body: string, insert: string) => replaceOnce(body, tableLine, `${insert}\n\n${tableLine}`);

test("links in the lineup section: components, fragments, and a new model above a removed flagship", () => {
  const base = today[LINEUP];
  // A model page in a component's href is a link too.
  for (const card of ['<Card title="Claude Zephyr 9" href="https://platform.claude.com/docs/en/models/zephyr-9/overview">', "<Card title='Claude Zephyr 9' href='/docs/en/models/zephyr-9/overview.md' />"]) {
    const result = discover({ ...today, [LINEUP]: aboveTable(base, card + (card.endsWith("/>") ? "" : "\n  New.\n</Card>")) });
    assert.deepEqual(result.watch.map((w) => [w.id, w.position, w.evidence[0].kind]), [["zephyr-9", -1, "docs-lineup"]], card);
  }
  // A link to a listed model's page with a fragment or query is that page, not a new entry.
  for (const href of ["https://platform.claude.com/docs/en/models/fable-5-2/overview#specifications", "/docs/en/models/opus-5-5/overview?tab=pricing"]) {
    const lineup = lineupOf({ ...today, [LINEUP]: aboveTable(base, `See [the specifications](${href}).`) });
    assert.deepEqual([lineup.excluded, lineup.watch, lineup.flagshipId], [[], [], "claude-fable-5-2"], href);
  }
  // A new model linked above the table while the stored flagship's column is gone: the stored lineup is kept.
  const withoutFable = base.split("\n").map((line) => {
    if (!line.startsWith("| ") || !line.includes(" | ") || !base.slice(base.indexOf("## Latest models"), base.indexOf("## All models")).includes(line)) return line;
    const cells = line.slice(1, -1).split("|");
    return cells.length === 5 ? "|" + [cells[0], ...cells.slice(2)].join("|") + "|" : line;
  }).join("\n");
  const moved = replaceOnce(withoutFable, "| Feature | Claude Opus 5.5 |", "Meet [Claude Zephyr 9](https://platform.claude.com/docs/en/models/zephyr-9/overview), our newest model.\n\n| Feature | Claude Opus 5.5 |");
  const base0 = lineupOf(today), previous = { entries: base0.entries, flagshipId: base0.flagshipId };
  const run = (body: string) => {
    const docs = { ...today, [LINEUP]: body }, result = discover(docs);
    assert.deepEqual(result.models.map((m) => m.id), ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"]);
    return buildLineup(result, adapter.allowed, confirmModels(adapter, result, reader(docs), previous), previous);
  };
  // The lineup prose still links the old flagship, which the all-models table files: that link holds nothing.
  // The unknown model linked in the section, above the table, keeps the stored lineup.
  const linked = run(moved);
  assert.deepEqual(linked.excluded.map((e) => [e.id, e.held, e.position]), [["zephyr-9", true, -1]]);
  assert.throws(() => assertUsableLineup(linked, previous), /Flagship would change to claude-opus-5-5 while zephyr-9/);
  // The same with the old flagship's link gone from the section.
  const gone = run(replaceOnce(moved, "Use [Claude Fable 5.2](https://platform.claude.com/docs/en/models/fable-5-2/overview) for", "Use the top model for"));
  assert.deepEqual(gone.excluded.map((e) => [e.id, e.held, e.position]), [["zephyr-9", true, -1]]);
  assert.throws(() => assertUsableLineup(gone, previous), /Flagship would change/);
});

// The Latest models table without one column, by its header name.
function withoutColumn(body: string, name: string) {
  const latest = body.slice(body.indexOf("## Latest models"), body.indexOf("## All models"));
  const header = latest.split("\n").find((line) => line.startsWith("| Feature |"))!;
  const index = header.slice(1, -1).split("|").findIndex((cell) => cell.trim() === name);
  assert.ok(index > 0, name);
  return body.split("\n").map((line) => {
    if (!line.startsWith("| ") || !latest.includes(line)) return line;
    const cells = line.slice(1, -1).split("|");
    return "|" + cells.filter((_, i) => i !== index).join("|") + "|";
  }).join("\n");
}

test("links that lag the lineup table: a catalogued older model holds nothing, an unknown one in the section is held (the reviewer's B1)", () => {
  const base0 = lineupOf(today), previous = { entries: base0.entries, flagshipId: base0.flagshipId };
  const opusUrl = `${DOCS}/models/opus-5-5/overview`;
  const run = (docs: Docs) => { const result = discover(docs); return { result, lineup: buildLineup(result, adapter.allowed, confirmModels(adapter, result, reader(docs), previous), previous) }; };
  const ids = (lineup: ReturnType<typeof lineupOf>) => lineup.entries.map((m) => m.id);
  // (a) Opus leaves the table while the section's prose still links it, by its name or by other words. The
  // all-models table still files it, so the link is to a catalogued model: nothing is held, the flagship stays.
  for (const body of [withoutColumn(today[LINEUP], "Claude Opus 5.5"), replaceOnce(withoutColumn(today[LINEUP], "Claude Opus 5.5"), "start with [Claude Opus 5.5](", "start with [the Opus model](")]) {
    const { result, lineup } = run({ ...today, [LINEUP]: body });
    assert.deepEqual([result.watch, lineup.excluded], [[], []]);
    assert.deepEqual([ids(lineup), lineup.flagshipId], [["claude-fable-5-2", "claude-sonnet-5-5", "claude-haiku-5-5"], "claude-fable-5-2"]);
    assert.doesNotThrow(() => assertUsableLineup(lineup, previous));
  }
  // (b) A new model takes Opus's column, with its own page and all-models row, while the prose still links Opus.
  const rename = (s: string) => s.replaceAll("Claude Opus 5.5", "Claude Opus 6").replaceAll("claude-opus-5-5", "claude-opus-6").replaceAll("/opus-5-5/", "/opus-6/");
  const prose = today[LINEUP].split("\n").find((line) => line.startsWith("If you’re unsure which model to use"))!;
  const opusRow = today[LINEUP].split("\n").find((line) => line.startsWith("| [Claude Opus 5.5]("))!;
  const renamed = replaceOnce(rename(today[LINEUP]), rename(prose), prose), opus6 = { [`${DOCS}/models/opus-6/overview.md`]: rename(today[`${opusUrl}.md`]) };
  // Opus 5.5 still filed in the all-models table: it simply leaves the lineup.
  const { result: filed, lineup: next } = run({ ...today, ...opus6, [LINEUP]: replaceOnce(renamed, rename(opusRow), `${rename(opusRow)}\n${opusRow}`) });
  assert.deepEqual([filed.watch, next.excluded], [[], []]);
  assert.deepEqual([ids(next), next.flagshipId], [["claude-fable-5-2", "claude-opus-6", "claude-sonnet-5-5", "claude-haiku-5-5"], "claude-fable-5-2"]);
  assert.doesNotThrow(() => assertUsableLineup(next, previous));
  // Opus 5.5 filed nowhere but linked in the section: an unreadable entry, matched to the published model by
  // its page URL (the slug differs from the API ID), which stays shown and held; Opus 6 is still published.
  const { result: unfiled, lineup: held } = run({ ...today, ...opus6, [LINEUP]: renamed });
  assert.deepEqual(unfiled.watch.map((w) => [w.id, w.url, w.position]), [["opus-5-5", opusUrl, -1]]);
  assert.deepEqual([ids(held), held.flagshipId], [["claude-fable-5-2", "claude-opus-6", "claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"], "claude-fable-5-2"]);
  assert.deepEqual(held.excluded.map((e) => [e.id, e.held, e.shown]), [["claude-opus-5-5", true, true]]);
  assert.doesNotThrow(() => assertUsableLineup(held, previous));
  // (c) A new model listed first while the prose still links older models: it becomes the flagship,
  // also when it takes the column of the old flagship the prose links.
  for (const body of [invented[LINEUP], withoutColumn(invented[LINEUP], "Claude Fable 5.2")]) {
    const { lineup } = run({ ...invented, [LINEUP]: body });
    assert.deepEqual([lineup.flagshipId, lineup.excluded], ["claude-zephyr-9", []]);
    assert.doesNotThrow(() => assertUsableLineup(lineup, previous));
  }
  // A link in the page introduction, above the lineup section's heading, is not a lineup entry.
  const intro = replaceOnce(today[LINEUP], "## Latest models\n", "Meet [Claude Zephyr 9](https://platform.claude.com/docs/en/models/zephyr-9/overview), our newest model.\n\n## Latest models\n");
  const { result: introduced, lineup: unchanged } = run({ ...today, [LINEUP]: intro });
  assert.deepEqual([introduced.watch, unchanged.excluded, unchanged.flagshipId], [[], [], "claude-fable-5-2"]);
});

test("statement wording: preview and request-access wording holds; limits on quantities do not", () => {
  for (const sentence of ["Claude Zephyr 9 is available in beta on the Claude API.", "To request access, apply to the program that covers your use case.", "It is available in research preview.", "Access is restricted to a small group of customers."]) {
    const docs = { ...invented, [zephyrPage]: replaceOnce(invented[zephyrPage], zephyrIntro, `${zephyrIntro}\n${sentence}\n`) };
    const lineup = lineupOf(docs);
    assert.deepEqual([lineup.excluded[0]?.id, lineup.excluded[0]?.held, lineup.flagshipId], ["claude-zephyr-9", true, "claude-fable-5-2"], sentence);
  }
  const page = today[fableUrl];
  for (const sentence of ["Claude Fable 5.2 is limited to 128K output tokens.", "It is limited to one image per request.", "Access is limited to 4,000 requests per minute."]) {
    const docs = { ...today, [fableUrl]: replaceOnce(page, "## Good to know\n", `## Good to know\n\n* ${sentence}\n`) };
    const lineup = lineupOf(docs);
    assert.deepEqual([lineup.flagshipId, lineup.excluded], ["claude-fable-5-2", []], sentence);
  }
  // A restriction on who may use the model holds it, in any section when it names the model (the reviewer's B4).
  const overview = "## Overview\n";
  for (const [where, sentence] of [["## How it compares\n", "Access to Claude Fable 5.2 is limited to organizations in the Cyber Verification Program."], [overview, "It offers these capabilities only to organizations verified through Anthropic’s verification programs."], ["## How it compares\n", "Claude Fable 5.2 offers these capabilities only to organizations verified through Anthropic’s verification programs."], [overview, "Access to this model is by application."], [overview, "It is available to approved organizations."]]) {
    const lineup = lineupOf({ ...today, [fableUrl]: replaceOnce(page, where, `${where}\n${sentence}\n`) });
    assert.deepEqual([lineup.excluded[0]?.id, lineup.excluded[0]?.held, lineup.excluded[0]?.shown, lineup.flagshipId], ["claude-fable-5-2", true, undefined, "claude-opus-5-5"], sentence);
  }
  // The captured sentence about the restricted sibling model holds nothing, even in the Overview.
  const sibling = page.split("\n").find((line) => line.startsWith("[Claude Mythos 5.2]"))!.split(". ")[0] + ".";
  assert.deepEqual(lineupOf({ ...today, [fableUrl]: replaceOnce(page, overview, `${overview}\n${sibling}\n`) }).excluded, []);
  // Launch copy naming who can use the model through which platforms is not a restriction (the reviewer's C).
  for (const sentence of ["Claude Zephyr 9 is available to customers on the Claude API, Amazon Bedrock, and Claude Models on Google Cloud.", "It is available to developers through the Claude API.", "Access to Claude Zephyr 9 is available to all developers on the Claude API.",
    // A status or limit scoped to a named platform or product is about that platform.
    "Claude Zephyr 9 is available in beta on Microsoft Foundry.", "It is limited to users on paid plans when used in claude.ai.", "Available in preview through Amazon Bedrock."]) {
    const docs = { ...invented, [zephyrPage]: replaceOnce(invented[zephyrPage], zephyrIntro, `${zephyrIntro}\n${sentence}\n`) };
    const lineup = lineupOf(docs);
    assert.deepEqual([lineup.flagshipId, lineup.excluded], ["claude-zephyr-9", []], sentence);
  }
});

test("parsing is linear in the shapes of a wide lineup: many columns, rows and links (2 MiB)", () => {
  const n = 6_500, cols = Array.from({ length: n }, (_, k) => k);
  const wide = [
    "## Latest models", "",
    `| Feature | ${cols.map((k) => `Claude X ${k}`).join(" | ")} |`,
    `| :-- | ${cols.map(() => ":--").join(" | ")} |`,
    `| Model page | ${cols.map((k) => `[Claude X ${k}](https://platform.claude.com/docs/en/models/x-${k}/overview)`).join(" | ")} |`,
    `| Claude API ID | ${cols.map((k) => `\`claude-x-${k}\``).join(" | ")} |`,
    "", `${cols.map((k) => `[Claude Y ${k}](/docs/en/models/y-${k}/overview) <Card href="/docs/en/models/z-${k}/overview" />`).join(" ")}`, "",
    "## All models", "", "| Model | Context |", "| :-- | :-- |",
    ...cols.map((k) => `| [Claude X ${k}](https://platform.claude.com/docs/en/models/x-${k}/overview) (limited availability) | 1M |`),
  ].join("\n");
  assert.ok(wide.length > 2 * 1024 * 1024 * 0.9 && wide.length < 2.2 * 1024 * 1024, String(wide.length));
  const started = Date.now();
  const result = adapter.discover((url) => (url === LINEUP ? wide : null), seen);
  assert.equal(result.models.length, n);
  assert.equal(result.models[0].lifecycle, "preview");
  assert.equal(result.watch.length, 2 * n);
  const docs = { ...today, [LINEUP]: wide };
  buildLineup(result, adapter.allowed, confirmModels(adapter, result, reader(docs)));
  const elapsed = Date.now() - started;
  assert.ok(elapsed < 2000, `${elapsed} ms`);
});

test("parsing is linear: 2 MiB hostile documents finish quickly", () => {
  const size = 2 * 1024 * 1024, fable = discover(today).models[0];
  const page = today[pageOf(fable)];
  const hostile: Record<string, string> = {
    "one line of #": "#".repeat(size),
    "malformed heading": "## " + "#a ".repeat(size / 3) + "x",
    "unclosed comment": "<!--" + "a".repeat(size),
    "unclosed script": "<script>" + "<!-".repeat(size / 3),
    "unclosed fence": "```\n" + "a\n".repeat(size / 2),
    "one table row": "|".repeat(size),
    "row of cells": "| a ".repeat(size / 4),
    "open links": "[a](".repeat(size / 4),
    "open brackets": "[".repeat(size),
    "spaces": " ".repeat(size),
    "digits": "1".repeat(size),
    "tags": "<".repeat(size),
  };
  for (const [label, junk] of Object.entries(hostile)) {
    const started = Date.now();
    for (const docs of [
      Object.fromEntries(Object.keys(today).map((url) => [url, junk])),
      // Junk inside otherwise valid pages, so parsing reaches the sections.
      Object.fromEntries(Object.entries(today).map(([url, body]) => [url, body.replace("## Specifications", () => `${junk}\n## Specifications`).replace("## All models", () => `${junk}\n## All models`).replace("### Effort levels", () => `${junk}\n### Effort levels`)])),
      { ...today, [pageOf(fable)]: page + junk },
    ]) {
      const doc = reader(docs);
      try { discover(docs); } catch { /* a failure is fine; only the time matters */ }
      try { adapter.confirm({ model: fable, doc }); } catch { /* as above */ }
      try { adapter.identity({ model: fable, doc }); } catch { /* as above */ }
      for (const name of FIELD_NAMES) try { adapter.fields[name]({ model: fable, doc }); } catch { /* as above */ }
    }
    const elapsed = Date.now() - started;
    assert.ok(elapsed < 2000, `${label}: ${elapsed} ms`);
  }
});
