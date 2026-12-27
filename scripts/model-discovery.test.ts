// Regressions for the 2026-11 discovery failures: a second model from the same
// launch must be its own catalog row with its own page, and a source that stops
// reading its upstream must say so.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { parseModelIndex, parseModelDetail, runOpenaiModels } from "@/lib/sources/openai/openai_models";
import { parseModelCards, parseModelDetail as parseGeminiDetail, runGeminiModels, unnamedModelLinks } from "@/lib/sources/gemini/gemini_models";
import { CATALOG_MODEL_ID, catalogPrice, officialModelPage, readCatalogModel } from "@/lib/model-directory";
import { staleSources, type SourceState } from "@/lib/source-health";
import { requestedIds as requestedModelIds } from "@/lib/benchmarks/selection";
import { isUnknownPath } from "@/middleware";
import { resetDatabase, state } from "./fixtures/catalog-database";
import "./incidents.test";
import "./news-ingest.test";

const launch = JSON.parse(readFileSync("scripts/fixtures/model-discovery/openai-2026-11-17.json", "utf8")).documents as { url: string; body: string }[];
const openaiIndex = launch[0].body;
const geminiLineup = (JSON.parse(readFileSync("scripts/fixtures/model-discovery/documents.json", "utf8")).providers.gemini as { url: string; body: string }[])[0].body;

/** Serve one body for the index URL; anything else is a 404. Records request headers. */
function serve(index: string, body: string, etag?: string) {
  const requests: { url: string; headers: Headers }[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    requests.push({ url, headers: new Headers(init?.headers) });
    return url === index ? new Response(body, { headers: etag ? { etag } : {} }) : new Response("missing", { status: 404 });
  }) as typeof fetch;
  return requests;
}
const OPENAI_INDEX = "https://developers.openai.com/api/docs/models.md";
const GEMINI_INDEX = "https://aistudio.google.com/docs/models.md";
const inserted = () => state.operations.filter((o) => o.kind === "insert").flatMap((o) => o.values as { id?: string; externalId?: string; displayName?: string }[]);

test("the GPT-6.2 launch index yields Astra and Sol as two models, and no listing pages", () => {
  const parsed = parseModelIndex(openaiIndex);
  const byId = new Map(parsed.map((m) => [m.id, m.displayName]));
  assert.equal(byId.get("gpt-6.2-astra"), "GPT-6.2 Astra");
  assert.equal(byId.get("gpt-6.2-sol"), "GPT-6.2 Sol");
  assert.equal(parsed.length, byId.size);
  assert.match(openaiIndex, /\(\/api\/docs\/models\/all\.md\)/); // the link that used to become a model called "all"
  assert.ok(!byId.has("all") && !byId.has("compare"));
  assert.deepEqual(parseModelIndex("[all models](/api/docs/models/all.md) [Compare](/api/docs/models/compare.md) [GPT-9](/api/docs/models/gpt-9.md)"), [{ id: "gpt-9", displayName: "GPT-9" }]);
  const [astra, sol] = [launch[1].body, launch[3].body].map(parseModelDetail);
  assert.deepEqual([astra.pricingIn, astra.pricingOut, sol.pricingIn, sol.pricingOut], ["8.0000", "40.0000", "2.0000", "10.0000"]);
  assert.deepEqual([astra.contextWindow, sol.contextWindow, astra.maxOutput], [1050000, 1050000, 128000]);
});

test("openai_models stores both launch models and removes the bogus listing row", async () => {
  resetDatabase([[], [], []]); // no recorded validators, no existing models, nothing left to enrich
  serve(OPENAI_INDEX, openaiIndex);
  const result = await runOpenaiModels();
  assert.equal(result.status, "ok");
  const rows = inserted();
  const modelRows = rows.filter((r) => r.id !== undefined), events = rows.filter((r) => r.externalId !== undefined);
  for (const id of ["gpt-6.2-astra", "gpt-6.2-sol"]) {
    assert.equal(modelRows.filter((r) => r.id === id).length, 1, id);
    assert.equal(events.filter((r) => r.externalId === id).length, 1, id);
  }
  assert.ok(!modelRows.some((r) => r.id === "all"));
  assert.equal(state.operations.filter((o) => o.kind === "delete").length, 2); // the "all" model row and its "new model" event
  assert.equal(result.inserted, modelRows.length);
});

test("a page that parses to too few models is a failed run that writes nothing from the listing", async () => {
  resetDatabase();
  serve(OPENAI_INDEX, "# Models\n\n[GPT-9](/api/docs/models/gpt-9.md)\n");
  await assert.rejects(runOpenaiModels(), /parsed only 1 models/);
  assert.deepEqual(state.operations, []);

  resetDatabase();
  serve(GEMINI_INDEX, "<!doctype html><title>Google AI Studio</title>"); // what the moved docs answered
  await assert.rejects(runGeminiModels(), /parsed 0 model cards/);
  assert.deepEqual(state.operations, []);

  // Rows already held and still waiting for their own detail page are topped up
  // as usual; that is the only write a failed listing may be followed by.
  resetDatabase([[], [{ id: "gpt-6.2-sol" }]]); // no recorded validators; one row needs enrichment
  globalThis.fetch = (async (input: RequestInfo | URL) => String(input) === OPENAI_INDEX ? new Response("# Models\n") : String(input).endsWith("/gpt-6.2-sol.md") ? new Response(launch[3].body) : new Response("missing", { status: 404 })) as typeof fetch;
  await assert.rejects(runOpenaiModels(), /parsed only 0 models/);
  assert.deepEqual((state.operations as { kind: string }[]).map((o) => o.kind), ["update"]); // no insert, no delete
});

test("a size-capped listing is reported as that, not as a status code", async () => {
  resetDatabase();
  globalThis.fetch = (async () => new Response("x", { headers: { "content-length": String(11 * 1024 * 1024) } })) as typeof fetch;
  await assert.rejects(runOpenaiModels(), /size cap/);
  await assert.rejects(runGeminiModels(), /size cap/);
  assert.deepEqual(state.operations, []);
});

test("an ID another provider already holds is reported, not silently dropped", async () => {
  // models.id is one key across providers. The insert skips the row; the run must say so.
  resetDatabase([[], [], [{ id: "gpt-6.2-sol", provider: "gemini" }], []], ["gpt-6.2-sol"]);
  serve(OPENAI_INDEX, openaiIndex);
  await assert.rejects(runOpenaiModels(), /already used by another provider, not stored: gpt-6\.2-sol/);
  const announced = inserted().filter((r) => r.externalId !== undefined).map((r) => r.externalId);
  assert.ok(announced.includes("gpt-6.2-astra") && !announced.includes("gpt-6.2-sol")); // no "new model" event for a row that does not exist

  // The same skip caused by an overlapping run of this provider is not an error.
  resetDatabase([[], [], [{ id: "gpt-6.2-sol", provider: "openai" }], []], ["gpt-6.2-sol"]);
  serve(OPENAI_INDEX, openaiIndex);
  assert.equal((await runOpenaiModels()).status, "ok");
});

test("a failed parse is not remembered as the current version of the page", async () => {
  // OpenAI's docs host is the one that sends validators today.
  resetDatabase();
  const openaiRequests = serve(OPENAI_INDEX, "# Models\n\n[GPT-9](/api/docs/models/gpt-9.md)\n", '"v2"');
  await assert.rejects(runOpenaiModels());
  await assert.rejects(runOpenaiModels());
  assert.equal(openaiRequests.filter((r) => r.url === OPENAI_INDEX).length, 2);
  for (const request of openaiRequests) assert.equal(request.headers.get("if-none-match"), null);

  resetDatabase();
  const requests = serve(GEMINI_INDEX, "<html>redesigned</html>", '"v2"');
  await assert.rejects(runGeminiModels());
  await assert.rejects(runGeminiModels()); // a warm container must fetch it again, unconditionally
  assert.equal(requests.filter((r) => r.url === GEMINI_INDEX).length, 2);
  for (const request of requests) assert.equal(request.headers.get("if-none-match"), null);

  resetDatabase([[], [], []]);
  serve(GEMINI_INDEX, geminiLineup);
  const recovered = await runGeminiModels();
  assert.equal(recovered.status, "ok");
  assert.ok(inserted().some((r) => r.id === "gemini-4-carbon") && inserted().some((r) => r.id === "gemini-4-hydrogen"));
});

test("stale means no successful read for three scheduled runs, whatever ran since", () => {
  const now = Date.parse("2026-11-17T12:00:00Z"), ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
  const registry = [{ key: "t1", tier: 1 }, { key: "t3_skipping", tier: 3 }, { key: "t3_fresh", tier: 3 }, { key: "t3_never", tier: 3 }, { key: "t2_late", tier: 2 }] as const;
  const rows: SourceState[] = [
    { source: "t1", status: "unchanged", startedAt: ago(5), lastGoodAt: ago(5) },
    // Ran two minutes ago, as it has every two hours for two weeks, and read nothing.
    { source: "t3_skipping", status: "skipped", startedAt: ago(2), lastGoodAt: null },
    { source: "t3_fresh", status: "skipped", startedAt: ago(2), lastGoodAt: ago(130) }, // one blip is not stale
    { source: "t2_late", status: "ok", startedAt: ago(91), lastGoodAt: ago(91) },
  ];
  assert.deepEqual(staleSources(rows, now, registry), ["t2_late", "t3_skipping"]); // never-run sources are reported separately
  assert.deepEqual(staleSources([{ source: "t1", status: "ok", startedAt: ago(1), lastGoodAt: "not-a-date" }], now, registry), ["t1"]); // unreadable is not fresh
});

test("every catalog-shaped model path reaches the app; malformed ones hard-404", () => {
  for (const id of ["gpt-6.2-sol", "gpt-6.2-astra", "gemini-4-carbon", "claude-fable-5-2", "o3", "text-embedding-3-large", "gemini-2.5-flash-native-audio-preview-12-2025"]) {
    assert.equal(isUnknownPath(`/models/${id}`), false, id);
    assert.ok(CATALOG_MODEL_ID.test(id), id);
    assert.deepEqual(requestedModelIds(id), [id]);
  }
  for (const path of ["/models/a", "/models/-leading", "/models/Upper-Case", "/models/has space", "/models/a%2Fb", "/models/<script>", "/models/gpt-6.2-sol/extra", `/models/${"a".repeat(101)}`]) assert.equal(isUnknownPath(path), true, path);
  assert.equal(isUnknownPath("/models"), false); // the legacy redirect root
  assert.deepEqual(requestedModelIds("gpt-6.2-sol,<script>,gpt-6.2-sol,../x"), ["gpt-6.2-sol"]);
});

test("a catalog lookup separates found, not found and unavailable", async () => {
  const row = { id: "gpt-6.2-sol", displayName: "GPT-6.2 Sol", provider: "openai", contextWindow: 1050000, maxOutput: 128000, pricingIn: "2.0000", pricingOut: "10.0000", capabilities: {}, firstSeenAt: new Date(), lastSeenAt: new Date() };
  const answering = (rows: unknown[]) => ({ select: () => ({ from: () => ({ where: () => ({ limit: async () => rows }) }) }) }) as never;
  assert.equal((await readCatalogModel("gpt-6.2-sol", answering([row]))).model?.displayName, "GPT-6.2 Sol");
  assert.deepEqual(await readCatalogModel("gpt-6.2-sol", answering([])), { model: null, unavailable: false });
  assert.deepEqual(await readCatalogModel("gpt-6.2-sol", null), { model: null, unavailable: true });
  const failing = { select: () => { throw new Error("connection refused"); } } as never;
  assert.deepEqual(await readCatalogModel("gpt-6.2-sol", failing), { model: null, unavailable: true });
  assert.deepEqual(await readCatalogModel("<script>", failing), { model: null, unavailable: false }); // never queried
  assert.deepEqual(await readCatalogModel("gpt-6.2-sol", answering([{ ...row, provider: "other" }])), { model: null, unavailable: false });
  assert.deepEqual([catalogPrice("8.0000"), catalogPrice("0.4000"), catalogPrice(null), catalogPrice("n/a")], ["8", "0.4", null, null]);
  assert.equal(officialModelPage("openai", "gpt-6.2-sol").url, "https://developers.openai.com/api/docs/models/gpt-6.2-sol");
  assert.equal(officialModelPage("gemini", "gemini-4-carbon").url, "https://aistudio.google.com/docs/models/gemini-4-carbon");
  // The page the lineup itself links to wins over the template.
  assert.deepEqual(officialModelPage("claude", "claude-zephyr-9", "https://platform.claude.com/docs/en/models/zephyr-9/overview"), { label: "Official model page", url: "https://platform.claude.com/docs/en/models/zephyr-9/overview" });
  assert.equal(officialModelPage("openai", "gpt-7-nova", null).url, "https://developers.openai.com/api/docs/models/gpt-7-nova");
});

// Since 2026-12-15 the Gemini docs arrive rendered (HTML tables, cards as paragraphs)
// where they used to carry Markdoc tags. Both captures are of the same official pages.
test("gemini_models reads the rendered docs as it read the tagged ones", async () => {
  const page = (name: string) => readFileSync(`scripts/fixtures/lineup/gemini/${name}`, "utf8");
  const tagged = parseModelCards(page("models.md")), rendered = parseModelCards(page("rendered/models.md"));
  assert.equal(rendered.length, 29);
  assert.equal(new Set(rendered.map((m) => m.id)).size, rendered.length);
  // Every model both captures list reads the same: ID, name, description and release stage.
  const shared = rendered.filter((r) => tagged.some((t) => t.id === r.id));
  assert.ok(shared.length >= 26);
  const reworded = shared.filter((r) => JSON.stringify(r) !== JSON.stringify(tagged.find((t) => t.id === r.id))).map((r) => r.id);
  assert.deepEqual(reworded, ["gemini-3.1-flash-live-preview"]); // Google reworded this one description between the captures
  assert.deepEqual(rendered.slice(0, 3), tagged.slice(0, 3));
  assert.deepEqual(rendered.filter((r) => !tagged.some((t) => t.id === r.id)).map((r) => [r.id, r.releaseStage]), [["gemini-live-1", null], ["gemini-live-duplex-1", null], ["lyria-4", "New"]]);
  for (const id of ["gemini-4-carbon", "gemini-4-neon", "gemini-4-hydrogen"]) {
    const detail = parseGeminiDetail(page(`rendered/${id}.md`));
    assert.deepEqual(detail, parseGeminiDetail(page(`${id}.md`)), id);
    assert.deepEqual([detail.contextWindow, detail.maxOutput, detail.capabilities.functionCalling, detail.capabilities.imageGeneration], [1048576, 65536, true, false], id);
  }

  // A card whose title cannot be read is skipped, not named by guess, and a card inside an HTML comment is not read.
  const lineupPage = page("rendered/models.md");
  const untitled = parseModelCards(lineupPage.replace("Gemini 4 Neon — ", "Gemini 4 Neon: "));
  assert.deepEqual([untitled.length, untitled.some((m) => m.id === "gemini-4-neon")], [28, false]);
  const hidden = parseModelCards("<!--\n\n[Gemini 9 Ghost](/docs/models/gemini-9-ghost) — Preview — hidden.\n\n-->\n\n" + lineupPage);
  assert.deepEqual([hidden.length, hidden.some((m) => m.id === "gemini-9-ghost")], [29, false]);
  // A tag shown in fenced code does not make the page a tagged one, and the sample is not read as a model.
  const sample = parseModelCards('\x60\x60\x60\n{% card href="/docs/models/gemini-9-ghost" title="Gemini 9 Ghost" variant="model" /%}\n\x60\x60\x60\n\n' + lineupPage);
  assert.deepEqual([sample.length, sample.some((m) => m.id === "gemini-9-ghost")], [29, false]);
  assert.deepEqual(parseGeminiDetail("\x60\x60\x60\n{% table %}\n\x60\x60\x60\n\n" + page("rendered/gemini-4-carbon.md")), parseGeminiDetail(page("rendered/gemini-4-carbon.md")));
  // A link to a model page followed by one phrase may be a card without a badge or a sentence. It never names
  // a model: the model keeps the name its card gives it, and one that no card lists is reported, not stored.
  const firstCard = lineupPage.split("\n").find((line) => line.startsWith("Gemini 4 Carbon — "))!;
  const sentence = (text: string, slug: string, rest = "still supported.") => lineupPage.replace(firstCard, `[${text}](/docs/models/${slug}) — ${rest}\n\n${firstCard}`);
  // The same when the line has a second dash, or opens with a word that is not a reviewed badge.
  for (const rest of ["still supported.", "still supported — but we recommend another model.", "Limited — for some accounts."]) {
    const renamed = sentence("Our fast model", "gemini-4-neon", rest);
    assert.deepEqual([parseModelCards(renamed), unnamedModelLinks(renamed)], [parseModelCards(lineupPage), []], rest);
    const unlisted = sentence("Our next model", "gemini-9-ghost", rest);
    assert.deepEqual([parseModelCards(unlisted), unnamedModelLinks(unlisted)], [parseModelCards(lineupPage), ["gemini-9-ghost"]], rest);
  }
  resetDatabase([[], [], []]);
  serve(GEMINI_INDEX, sentence("Our next model", "gemini-9-ghost"));
  await assert.rejects(runGeminiModels(), /model page linked by a line that is a card without a reviewed badge, or a sentence; not read: gemini-9-ghost/);
  // The rest of the page was stored before the report.
  assert.deepEqual([inserted().some((r) => r.id === "gemini-9-ghost"), inserted().filter((r) => r.id === "gemini-4-carbon").length], [false, 1]);

  resetDatabase([[], [], []]);
  serve(GEMINI_INDEX, page("rendered/models.md"));
  const result = await runGeminiModels();
  assert.equal(result.status, "ok");
  for (const id of ["gemini-4-carbon", "gemini-4-neon", "gemini-4-hydrogen", "gemini-live-1"]) assert.equal(inserted().filter((r) => r.id === id).length, 1, id);
});
