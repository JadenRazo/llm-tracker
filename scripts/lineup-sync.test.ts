import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { sql } from "drizzle-orm";
import * as schema from "@/lib/db/schema";
import type { Database } from "@/lib/db";
import type { Provider } from "@/lib/providers";
import { migrateLineup } from "@/lib/lineup/migration";
import { discoverLineup, enrichLineup, failOnError, FIELD_ERRORS, LINEUP_HOLDS } from "@/lib/lineup/sync";
import { lineupHealth, lineupReasons, type LineupHealthProvider } from "@/lib/lineup/health";
import { readLineup, readProfile, type ModelPageData } from "@/lib/lineup/read";
import { documentHash } from "@/lib/lineup/fetch";
import type { DetailContext, DiscoveredModel, EvidenceKind, ProfileFields, ProviderAdapter } from "@/lib/lineup/types";
import { assertLineupStatus } from "./assert-lineup-status.mjs";
import { flagshipMarked, liveProblems } from "./verify-lineup-live.mjs";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// Invented provider site and models: storage must not depend on any real name.
const HOST = "https://docs.example-lab.test";
const LINEUP = `${HOST}/models`, NOTES = `${HOST}/release-notes`, PRICING = `${HOST}/pricing`;
const allowed = (url: string) => url.startsWith(`${HOST}/`);

/** The site the fake fetch serves. A missing URL is a 404. */
type Site = Map<string, { status: number; body: string }>;
interface Listed { id: string; name?: string; lifecycle?: string; kind?: string; source?: "lineup" | "catalog" }
const lineupDoc = (models: Listed[]) => ["# Models", ...models.map((m) => `${m.source === "catalog" ? "?" : "-"} ${m.id} | ${m.name ?? m.id.toUpperCase()} | ${m.lifecycle ?? "unknown"} | ${m.kind ?? "unknown"}`)].join("\n");
const modelPage = (id: string, over: Record<string, string | null> = {}) => Object.entries({ id, inputs: "text,image", outputs: "text", context: "500000", output: "64000", reasoning: "low,high", access: "Example API", released: "2026-12-01", status: "generally available", ...over })
  .filter(([, v]) => v !== null).map(([k, v]) => `${k}: ${v}`).join("\n");
function site(models: Listed[], pricing: Record<string, string> = {}): Site {
  const s: Site = new Map([[LINEUP, { status: 200, body: lineupDoc(models) }], [NOTES, { status: 200, body: "# Release notes" }]]);
  for (const m of models) s.set(`${HOST}/models/${m.id}`, { status: 200, body: modelPage(m.id) });
  s.set(PRICING, { status: 200, body: models.map((m) => `${m.id}: ${pricing[m.id] ?? "3 / 12"}`).join("\n") });
  return s;
}

const stats = { requests: 0, inFlight: 0, maxInFlight: 0, urls: [] as string[] };
function fakeFetch(s: Site): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input), entry = s.get(url);
    stats.requests++; stats.urls.push(url); stats.inFlight++; stats.maxInFlight = Math.max(stats.maxInFlight, stats.inFlight);
    try {
      await new Promise((r) => setTimeout(r, 2));
      if (!entry) return new Response("missing", { status: 404 });
      const etag = `"${documentHash(entry.body).slice(0, 16)}"`;
      if (entry.status === 200 && new Headers(init?.headers).get("If-None-Match") === etag) return new Response(null, { status: 304, headers: { etag } });
      return new Response(entry.body, { status: entry.status, headers: { etag } });
    } finally { stats.inFlight--; }
  }) as typeof fetch;
}
const resetStats = () => Object.assign(stats, { requests: 0, inFlight: 0, maxInFlight: 0, urls: [] });

const line = (body: string, key: string) => {
  const m = body.match(new RegExp(`^${key.replace(/[.]/g, "\\.")}: (.+)$`, "m"));
  if (!m) throw new Error(`${key} not stated`);
  return m[1];
};
function fakeAdapter(over: Partial<ProviderAdapter> = {}, fields: Partial<ProviderAdapter["fields"]> = {}): ProviderAdapter {
  const page = (ctx: DetailContext) => ctx.doc(ctx.model.url);
  const at = (ctx: DetailContext) => ctx.model.url;
  return {
    provider: "openai", allowed, discoveryDocuments: [LINEUP], optionalDiscoveryDocuments: [NOTES],
    discover(doc, seenAt) {
      const body = doc(LINEUP)!;
      if (!body.startsWith("# Models")) throw new Error("Lineup heading not found");
      const models: DiscoveredModel[] = body.split("\n").slice(1).map((row, position) => {
        const [mark, rest] = [row.slice(0, 1), row.slice(2)];
        const [id, name, lifecycle, kind] = rest.split(" | ");
        const kindOf: EvidenceKind = mark === "?" ? "third-party-catalog" : "docs-lineup";
        return { id, name, tagline: null, url: `${HOST}/models/${id}`, position, lifecycle: lifecycle as DiscoveredModel["lifecycle"], modelClass: kind as DiscoveredModel["modelClass"], releasedOn: null,
          evidence: [{ kind: kindOf, url: kindOf === "docs-lineup" ? LINEUP : `https://catalog.example.test/${id}`, seenAt }] };
      });
      return { models, watch: [] };
    },
    confirmationDocuments: (m) => [m.url],
    confirm(ctx) {
      const body = page(ctx);
      if (line(body, "id") !== ctx.model.id) throw new Error("Model page is for another model");
      const status = body.match(/^status: (.+)$/m)?.[1], outputs = body.match(/^outputs: (.+)$/m)?.[1];
      return {
        lifecycle: status === "generally available" ? "ga" : status === "preview" || status === "deprecated" ? status : "unknown",
        modelClass: outputs === undefined ? "unknown" : outputs.split(",").includes("text") ? "chat" : "other",
      };
    },
    detailDocuments: (m) => [m.url, PRICING],
    identity(ctx) { if (line(page(ctx), "id") !== ctx.model.id) throw new Error("Model page is for another model"); },
    fields: {
      inputs: (ctx) => ({ value: line(page(ctx), "inputs").split(",") as ("text" | "image")[], sourceUrl: at(ctx) }),
      outputs: (ctx) => ({ value: line(page(ctx), "outputs").split(",") as "text"[], sourceUrl: at(ctx) }),
      context: (ctx) => ({ value: { tokens: Number(line(page(ctx), "context")), kind: "context" }, sourceUrl: at(ctx) }),
      output: (ctx) => ({ value: { tokens: Number(line(page(ctx), "output")) }, sourceUrl: at(ctx) }),
      reasoning: (ctx) => ({ value: { levels: line(page(ctx), "reasoning").split(","), mode: null, default: null }, sourceUrl: at(ctx) }),
      pricing: (ctx) => {
        const stated = line(ctx.doc(PRICING), ctx.model.id), m = stated.match(/^(\d+(?:\.\d+)?) \/ (\d+(?:\.\d+)?)$/);
        if (!m) throw new Error(`Unrecognized pricing: ${stated}`);
        return { value: { input: Number(m[1]), output: Number(m[2]), changes: [], note: "Standard rates." }, sourceUrl: PRICING };
      },
      access: (ctx) => ({ value: line(page(ctx), "access"), sourceUrl: at(ctx) }),
      availability: (ctx) => ({ value: { status: "active", releasedOn: line(page(ctx), "released"), retiresOn: null }, sourceUrl: at(ctx) }),
      ...fields,
    },
    ...over,
  };
}
const adapters = (adapter: ProviderAdapter) => ({ claude: adapter, openai: adapter, gemini: adapter }) as Record<Provider, ProviderAdapter>;
const P: Provider = "openai";
const OLDREASON = "It left the current lineup section, but the lineup page still lists it further down, and its own page does not rule it out";

// ---- Pure: deploy gate --------------------------------------------------------

const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const healthy = () => ({ ok: false, providers: ["claude", "openai", "gemini"].map((provider) => ({
  provider, flagshipId: `${provider}-model-a`, discoveredAt: ago(5 * 60_000), discoveryAgeSeconds: 300, discoveryError: null as string | null, excluded: [], watch: [], status: "degraded",
  models: [{ id: `${provider}-model-a`, name: "A", fields: { pricing: "pending", context: "verified" }, errors: [{ field: "pricing", error: "Unrecognized pricing: weekend surcharge", failedAt: ago(0), verifiedAt: null }] }],
})) });

test("deploy gate: field errors warn, discovery problems fail", () => {
  const warnings = assertLineupStatus(healthy());
  assert.ok(warnings.some((w: string) => /openai openai-model-a pricing: Unrecognized pricing/.test(w)));
  assert.ok(assertLineupStatus({ lineup: healthy() }).length >= 3, "accepts the /api/health shape too");
  const broken = (change: (s: ReturnType<typeof healthy>) => void) => { const s = healthy(); change(s); return s; };
  assert.throws(() => assertLineupStatus(broken((s) => { s.providers.pop(); })), /Every provider/);
  assert.throws(() => assertLineupStatus(broken((s) => { s.providers[1].models = []; })), /openai: no stored lineup/);
  assert.ok(assertLineupStatus(broken((s) => { s.providers[1].discoveredAt = ago(31 * 60_000); })).some((w: string) => /openai: no successful discovery in the last 30 minutes/.test(w)), "a stale discovery warns: the stored lineup is still shown");
  assert.throws(() => assertLineupStatus(broken((s) => { s.providers[1].discoveredAt = null as unknown as string; })), /openai: no successful discovery recorded/);
  assert.throws(() => assertLineupStatus(broken((s) => { s.providers[1].flagshipId = "elsewhere"; })), /openai: no flagship/);
  assert.throws(() => assertLineupStatus({ ok: false, providers: [], reason: "Lineup state unavailable" }));
  const failingButFresh = broken((s) => { s.providers[1].discoveryError = "Official document returned HTTP 500"; });
  assert.ok(assertLineupStatus(failingButFresh).some((w: string) => /latest discovery attempt failed/.test(w)), "one failed tick after a fresh success warns");
});

test("an unavailable database is unavailable, not an empty lineup", async () => {
  assert.equal(await readLineup(null), null);
  assert.equal(await readProfile("omega-3-core", null), null);
  const down = { transaction: async () => { throw new Error("connection refused"); } } as unknown as Database;
  assert.equal(await readLineup(down), null);
  assert.equal(await readProfile("omega-3-core", down), null);
});

// ---- Isolated PostgreSQL ------------------------------------------------------

const testUrl = process.env.FRONTIER_TEST_DATABASE_URL;
function guardedUrl(raw: string) {
  const url = new URL(raw);
  if (!["127.0.0.1", "localhost"].includes(url.hostname) || url.pathname !== "/frontier_test") throw new Error("Refusing a database other than the local frontier_test");
  return raw;
}
let pool: Pool, db: Database;
before(() => { if (testUrl) { pool = new Pool({ connectionString: guardedUrl(testUrl), max: 5 }); db = drizzle(pool, { schema }) as Database; } });
after(async () => { await pool?.end(); });
const dbTest = (name: string, fn: () => Promise<void>) => test(name, { skip: !testUrl }, fn);
/** Touches only the three lineup tables. */
async function reset() {
  await db.execute(sql`drop table if exists lineup_states, model_profiles, lineup_documents`);
  await migrateLineup(db);
}
const profileRow = async (id: string) => (await db.select().from(schema.modelProfiles).where(sql`provider = ${P} and model_id = ${id}`))[0];
const stateRow = async () => (await db.select().from(schema.lineupStates).where(sql`provider = ${P}`))[0];
const lineupOf = async () => (await readLineup(db))!.find((p) => p.provider === P)!;
const displays = (fields: ProfileFields) => Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, v?.value === null ? "pending" : v?.error ? "kept" : "verified"]));

test("the database guard refuses anything but a local frontier_test", () => {
  assert.throws(() => guardedUrl("postgresql://u:p@db.example.test:5432/frontier_test"), /Refusing/);
  assert.throws(() => guardedUrl("postgresql://u:p@127.0.0.1:5432/production"), /Refusing/);
  assert.equal(guardedUrl("postgresql://u:p@localhost:5432/frontier_test"), "postgresql://u:p@localhost:5432/frontier_test");
});

dbTest("migration is additive, atomic and idempotent", async () => {
  await db.execute(sql`drop table if exists lineup_states, model_profiles, lineup_documents`);
  assert.equal((await discoverLineup(P, db, fakeFetch(site([{ id: "omega-3-core" }])), adapters(fakeAdapter()))).status, "skipped", "runs before the migration skip");
  assert.equal((await enrichLineup(P, db, fakeFetch(site([])), adapters(fakeAdapter()))).status, "skipped");
  assert.equal(await readLineup(db), null, "no tables yet reads as unavailable");
  const columns = async () => (await db.execute<{ t: string }>(sql`select table_name || '.' || column_name || ':' || data_type || ':' || coalesce(column_default, '') as t from information_schema.columns
    where table_schema = 'public' and table_name not in ('lineup_states', 'model_profiles', 'lineup_documents') order by 1`)).rows.map((r) => r.t);
  const columnsBefore = await columns();
  const interrupted = { transaction: (callback: (tx: unknown) => Promise<void>) => db.transaction(async (tx) => {
    let statements = 0;
    return callback(new Proxy(tx, { get(target, property, receiver) {
      if (property === "execute") return async (query: Parameters<typeof tx.execute>[0]) => { if (++statements === 5) throw new Error("Interrupted migration"); return tx.execute(query); };
      return Reflect.get(target, property, receiver);
    } }));
  }) } as unknown as Database;
  await assert.rejects(migrateLineup(interrupted), /Interrupted migration/);
  assert.equal((await db.execute<{ name: string | null }>(sql`select to_regclass('lineup_states')::text as name`)).rows[0].name, null, "a failed migration leaves nothing behind");
  assert.deepEqual(await migrateLineup(db), { ok: true, migration: "lineup-v1" });
  await discoverLineup(P, db, fakeFetch(site([{ id: "omega-3-core" }])), adapters(fakeAdapter()));
  assert.deepEqual(await migrateLineup(db), { ok: true, migration: "lineup-v1" });
  assert.equal((await lineupOf()).entries.length, 1, "a second migration keeps the data");
  assert.deepEqual(await columns(), columnsBefore, "no existing table changed");
});

dbTest("discovery publishes a new model in one run, even when no field can be read", async () => {
  await reset();
  const unreadable = fakeAdapter({}, Object.fromEntries(["inputs", "outputs", "context", "output", "reasoning", "pricing", "access", "availability"].map((f) => [f, () => { throw new Error("Section not found"); }])) as Partial<ProviderAdapter["fields"]>);
  const result = await discoverLineup(P, db, fakeFetch(site([{ id: "omega-3-core", name: "Omega 3 Core" }])), adapters(unreadable));
  assert.equal(result.error, undefined, "unreadable fields are not a discovery failure");
  assert.equal(result.status, "ok"); assert.equal(result.inserted, 1);
  const lineup = await lineupOf();
  assert.deepEqual(lineup.entries.map((e) => [e.model.id, e.model.name, e.flagship]), [["omega-3-core", "Omega 3 Core", true]]);
  assert.ok(lineup.discoveredAt && lineup.error === null);
  const fields = lineup.entries[0].profile!.fields;
  assert.equal(Object.keys(fields).length, 8);
  for (const state of Object.values(fields)) { assert.equal(state?.value, null); assert.equal(state?.error, "Section not found"); }
  const evidence = lineup.entries[0].model.evidence[0];
  assert.equal(evidence.hash, documentHash(site([{ id: "omega-3-core", name: "Omega 3 Core" }]).get(LINEUP)!.body), "evidence records the hash of the document read");

  // Three new models: two are enriched in the discovery run, the third waits, pending and unattempted.
  await reset(); resetStats();
  const three = [{ id: "omega-3-max" }, { id: "omega-3-core" }, { id: "omega-3-lite" }];
  const run = await discoverLineup(P, db, fakeFetch(site(three)), adapters(fakeAdapter()));
  assert.equal(run.status, "ok"); assert.equal(run.inserted, 3);
  const [max, core, lite] = (await lineupOf()).entries;
  assert.deepEqual(displays(max.profile!.fields), Object.fromEntries(Object.keys(max.profile!.fields).map((k) => [k, "verified"])));
  assert.equal(Object.keys(core.profile!.fields).length, 8);
  assert.deepEqual(lite.profile, { fields: {}, identityError: null, attemptedAt: null }, "the third new model is published with every field pending");
  assert.ok(stats.requests <= 14 && stats.maxInFlight <= 2);
  const enriched = await enrichLineup(P, db, fakeFetch(site(three)), adapters(fakeAdapter()));
  assert.equal(enriched.error, undefined); assert.equal(enriched.updated, 3);
  assert.equal((await lineupHealth(db)).providers.find((p) => p.provider === P)!.status, "current");
  const again = await discoverLineup(P, db, fakeFetch(site(three)), adapters(fakeAdapter()));
  assert.deepEqual([again.status, again.inserted, again.updated], ["unchanged", 0, 0], "re-reading the same lineup changes nothing");
});

dbTest("a new first entry becomes the flagship; the previous one stays and its profile is untouched", async () => {
  await reset();
  await discoverLineup(P, db, fakeFetch(site([{ id: "omega-3-core" }, { id: "omega-3-lite" }])), adapters(fakeAdapter()));
  const previousFlagship = await profileRow("omega-3-core");
  assert.equal((await lineupOf()).entries[0].flagship, true);
  const launch = site([{ id: "omega-4-core", name: "Omega 4 Core" }, { id: "omega-3-core" }, { id: "omega-3-lite" }]);
  const run = await discoverLineup(P, db, fakeFetch(launch), adapters(fakeAdapter()));
  assert.equal(run.status, "ok"); assert.equal(run.inserted, 1);
  const lineup = await lineupOf();
  assert.deepEqual(lineup.entries.map((e) => [e.model.id, e.model.position, e.flagship]), [["omega-4-core", 0, true], ["omega-3-core", 1, false], ["omega-3-lite", 2, false]]);
  assert.equal((await stateRow()).flagshipId, "omega-4-core");
  assert.deepEqual(await profileRow("omega-3-core"), previousFlagship);
  assert.equal(lineup.entries[0].profile?.fields.context?.value?.tokens, 500_000, "the new flagship is enriched in the same run");
});

dbTest("a failed or unusable discovery keeps the stored lineup and records the error", async () => {
  await reset();
  const good = site([{ id: "omega-3-core" }, { id: "omega-3-lite" }]);
  await discoverLineup(P, db, fakeFetch(good), adapters(fakeAdapter()));
  const stored = await stateRow();
  const check = async (result: Awaited<ReturnType<typeof discoverLineup>>, pattern: RegExp) => {
    assert.match(result.error ?? "", pattern); assert.ok(result.error?.startsWith("openai lineup: "));
    await assert.rejects(failOnError(Promise.resolve(result)), (e: Error) => pattern.test(e.message), "the registry wrapper makes the runner record a failure");
    const state = await stateRow();
    assert.deepEqual([state.entries, state.flagshipId, state.discoveredAt], [stored.entries, stored.flagshipId, stored.discoveredAt]);
    assert.match(state.error ?? "", pattern); assert.ok(state.attemptedAt! > stored.attemptedAt!);
    const health = (await lineupHealth(db)).providers.find((p) => p.provider === P)!;
    assert.equal(health.status, "failed"); assert.match(health.discoveryError ?? "", pattern); assert.equal(health.models.length, 2);
  };
  await check(await discoverLineup(P, db, fakeFetch(good), adapters(fakeAdapter({ discover: () => { throw new Error("Lineup table changed shape"); } }))), /Lineup table changed shape/);
  const down = new Map(good); down.set(LINEUP, { status: 500, body: "error" });
  await check(await discoverLineup(P, db, fakeFetch(down), adapters(fakeAdapter())), /Official document returned HTTP 500: https:\/\/docs\.example-lab\.test\/models$/);
  const empty = new Map(good); empty.set(LINEUP, { status: 200, body: lineupDoc([{ id: "omega-3-preview", lifecycle: "preview" }]) });
  await check(await discoverLineup(P, db, fakeFetch(empty), adapters(fakeAdapter())), /no generally available text model/);
  const notesDown = new Map(good); notesDown.delete(NOTES);
  const optional = await discoverLineup(P, db, fakeFetch(notesDown), adapters(fakeAdapter()));
  assert.equal(optional.error, undefined, "an optional document may be missing");
  assert.equal((await stateRow()).error, null, "the next success clears the error");

  // A database failure is reported without SQL parameters (document bodies).
  const published = await stateRow();
  const secret = "BODY-MARKER-never-in-logs";
  const leaky = site([{ id: "omega-5-new", name: secret }]);
  await db.execute(sql`create or replace function lineup_test_reject() returns trigger language plpgsql as $$begin raise exception 'fixture publication failure'; end$$`);
  await db.execute(sql`create trigger lineup_test_reject before insert on model_profiles for each row execute function lineup_test_reject()`);
  try {
    const failed = await discoverLineup(P, db, fakeFetch(leaky), adapters(fakeAdapter()));
    assert.match(failed.error ?? "", /^openai lineup: Database publication failed/);
    assert.ok(!failed.error!.includes(secret) && !/Failed query/.test(failed.error!));
    const state = await stateRow();
    assert.deepEqual(state.entries, published.entries, "the failed transaction published nothing");
    assert.match(state.error ?? "", /Database publication failed/);
  } finally { await db.execute(sql`drop trigger lineup_test_reject on model_profiles`); }
});

dbTest("enrichment: one unreadable field is pending, fixed next run, kept with its date on a later miss", async () => {
  await reset();
  const docs = site([{ id: "omega-3-core" }, { id: "omega-3-lite" }], { "omega-3-core": "3 / 12, doubled on weekends" });
  await discoverLineup(P, db, fakeFetch(docs), adapters(fakeAdapter()));
  const first = await enrichLineup(P, db, fakeFetch(docs), adapters(fakeAdapter()));
  assert.equal(first.status, "ok"); assert.equal(first.updated, 2);
  assert.equal(first.error, `openai ${FIELD_ERRORS}: omega-3-core: pricing: Unrecognized pricing: 3 / 12, doubled on weekends`);
  await assert.rejects(failOnError(Promise.resolve(first)), /omega-3-core: pricing/);
  let core = (await lineupOf()).entries[0].profile!;
  assert.equal(core.fields.pricing?.value, null); assert.match(core.fields.pricing?.error ?? "", /Unrecognized pricing/);
  for (const name of ["inputs", "outputs", "context", "output", "reasoning", "access", "availability"] as const) assert.equal(core.fields[name]?.error, null, name);
  let health = (await lineupHealth(db)).providers.find((p) => p.provider === P)!;
  assert.equal(health.status, "degraded"); assert.equal(health.models[0].fields.pricing, "pending");
  assert.deepEqual(lineupReasons({ providers: [health] }), ["lineup: openai pricing pending for omega-3-core"]);

  docs.set(PRICING, { status: 200, body: "omega-3-core: 3 / 12\nomega-3-lite: 1 / 4" });
  const fixed = await enrichLineup(P, db, fakeFetch(docs), adapters(fakeAdapter()));
  assert.equal(fixed.error, undefined);
  core = (await lineupOf()).entries[0].profile!;
  const verifiedAt = core.fields.pricing!.verifiedAt;
  assert.deepEqual([core.fields.pricing?.value?.input, core.fields.pricing?.error], [3, null]);
  health = (await lineupHealth(db)).providers.find((p) => p.provider === P)!;
  assert.equal(health.status, "current");

  docs.set(PRICING, { status: 404, body: "" });
  const missed = await enrichLineup(P, db, fakeFetch(docs), adapters(fakeAdapter()));
  assert.match(missed.error ?? "", /^openai enrichment field errors: omega-3-core: pricing: Official document returned HTTP 404: https:\/\/docs\.example-lab\.test\/pricing; omega-3-lite: pricing/);
  core = (await lineupOf()).entries[0].profile!;
  assert.deepEqual([core.fields.pricing?.value?.input, core.fields.pricing?.verifiedAt], [3, verifiedAt], "the last verified price is kept with its own date");
  assert.ok(core.fields.pricing?.failedAt && core.fields.pricing.failedAt > verifiedAt!);
  assert.ok((core.fields.context?.verifiedAt ?? "") > (verifiedAt ?? ""), "fields that do not read the missing page are verified again");
  health = (await lineupHealth(db)).providers.find((p) => p.provider === P)!;
  assert.equal(health.models[0].fields.pricing, "kept");
  assert.deepEqual(health.models[0].errors.map((e) => [e.field, e.verifiedAt]), [["pricing", verifiedAt]]);
  assert.match(lineupReasons({ providers: [health] })[0], /^lineup: openai pricing kept for omega-3-core \(\+1 more\)$/);

  // A page that belongs to another model publishes nothing from it.
  docs.set(PRICING, { status: 200, body: "omega-3-core: 3 / 12\nomega-3-lite: 1 / 4" });
  docs.set(`${HOST}/models/omega-3-lite`, { status: 200, body: modelPage("omega-3-core") });
  const wrong = await enrichLineup(P, db, fakeFetch(docs), adapters(fakeAdapter()));
  assert.match(wrong.error ?? "", /omega-3-lite: identity: Model page is for another model/);
  const lite = (await lineupOf()).entries[1].profile!;
  assert.equal(lite.identityError, "Model page is for another model");
  assert.ok(Object.values(lite.fields).every((s) => s?.value !== null && /identity not confirmed/.test(s?.error ?? "")));
});

dbTest("enrichment keeps to the request budget and reaches every model across runs", async () => {
  await reset();
  const many = Array.from({ length: 12 }, (_, i) => ({ id: `omega-model-${String(i).padStart(2, "0")}` }));
  const docs = site(many);
  for (const m of many) docs.set(`${HOST}/limits/${m.id}`, { status: 200, body: "limits" });
  const wide = fakeAdapter({ detailDocuments: (m) => [m.url, `${HOST}/limits/${m.id}`, PRICING] });
  resetStats();
  const discovered = await discoverLineup(P, db, fakeFetch(docs), adapters(wide));
  assert.equal(discovered.error, undefined); assert.equal(discovered.inserted, 12);
  assert.ok(stats.requests <= 14 && stats.maxInFlight <= 2, `${stats.requests} requests, ${stats.maxInFlight} in flight`);
  const attempted = async () => (await db.execute<{ n: number }>(sql`select count(*)::int as n from model_profiles where provider = ${P} and attempted_at is not null`)).rows[0].n;
  assert.equal(await attempted(), 0, "confirming twelve pages on a cold cache used the budget; new fields wait for enrichment");
  resetStats();
  const first = await enrichLineup(P, db, fakeFetch(docs), adapters(wide));
  assert.equal(first.error, undefined);
  assert.ok(stats.requests <= 14 && stats.maxInFlight <= 2, `${stats.requests} requests`);
  assert.equal(first.updated, 6, "pricing page plus two pages for each of six models");
  assert.equal(await attempted(), 6);
  resetStats();
  const second = await enrichLineup(P, db, fakeFetch(docs), adapters(wide));
  assert.equal(await attempted(), 12, "never-attempted models go first");
  assert.ok(second.updated === 6 && stats.requests <= 14);
});

dbTest("a model that leaves the lineup keeps its profile and page", async () => {
  await reset();
  const docs = site([{ id: "omega-3-core" }, { id: "omega-2-core" }]);
  await discoverLineup(P, db, fakeFetch(docs), adapters(fakeAdapter()));
  const leaving = await profileRow("omega-2-core");
  await discoverLineup(P, db, fakeFetch(site([{ id: "omega-3-core" }])), adapters(fakeAdapter()));
  assert.deepEqual((await lineupOf()).entries.map((e) => e.model.id), ["omega-3-core"]);
  assert.deepEqual(await profileRow("omega-2-core"), leaving);
  const archived = await readProfile("omega-2-core", db) as ModelPageData;
  assert.deepEqual([archived.archived, archived.model, archived.flagship, archived.name, archived.provider], [true, null, false, "OMEGA-2-CORE", "openai"]);
  assert.equal(archived.profile.fields.context?.value?.tokens, 500_000);
  const current = await readProfile("omega-3-core", db) as ModelPageData;
  assert.deepEqual([current.archived, current.flagship, current.model?.id], [false, true, "omega-3-core"]);
  assert.equal(await readProfile("omega-9-unknown", db), "missing");
  assert.equal(await readProfile("Not An ID!", db), "missing");
  await enrichLineup(P, db, fakeFetch(docs), adapters(fakeAdapter()));
  assert.deepEqual(await profileRow("omega-2-core"), leaving, "enrichment reads only the current lineup");
});

dbTest("watch and excluded entries are stored and reported but never published", async () => {
  await reset();
  const docs = site([{ id: "omega-9-leak", name: "Omega 9 Leak", source: "catalog" }, { id: "omega-3-core" }, { id: "omega-3-voice", kind: "other" }, { id: "omega-4-preview", lifecycle: "preview" }]);
  await discoverLineup(P, db, fakeFetch(docs), adapters(fakeAdapter()));
  const state = await stateRow();
  assert.deepEqual((state.watch as { id: string; reason: string }[]).map((w) => [w.id, w.reason]), [["omega-9-leak", "No first-party source lists this model"]]);
  assert.deepEqual((state.excluded as { id: string }[]).map((e) => e.id).sort(), ["omega-3-voice", "omega-4-preview"]);
  assert.deepEqual((await lineupOf()).entries.map((e) => e.model.id), ["omega-3-core"]);
  assert.equal(state.flagshipId, "omega-3-core");
  assert.equal(await profileRow("omega-9-leak"), undefined, "a watched ID gets no profile");
  const health = (await lineupHealth(db)).providers.find((p) => p.provider === P)!;
  assert.deepEqual(health.watch.map((w) => w.id), ["omega-9-leak"]);
  assert.deepEqual(health.models.map((m) => m.id), ["omega-3-core"]);
});

dbTest("health: missing, stale and current, and ok only when every provider is current", async () => {
  await reset();
  let health = await lineupHealth(db);
  assert.equal(health.ok, false); assert.deepEqual(health.providers.map((p) => [p.provider, p.status]), [["claude", "missing"], ["openai", "missing"], ["gemini", "missing"]]);
  assert.deepEqual(lineupReasons(health), ["lineup: claude discovery missing", "lineup: openai discovery missing", "lineup: gemini discovery missing"]);
  for (const provider of ["claude", "openai", "gemini"] as const) await discoverLineup(provider, db, fakeFetch(site([{ id: `omega-${provider}` }])), adapters(fakeAdapter({ provider })));
  health = await lineupHealth(db);
  assert.equal(health.ok, true); assert.deepEqual(lineupReasons(health), []);
  assert.deepEqual(assertLineupStatus(health), []);
  await db.execute(sql`update lineup_states set discovered_at = now() - interval '31 minutes' where provider = 'gemini'`);
  health = await lineupHealth(db);
  assert.equal(health.providers.find((p) => p.provider === "gemini")!.status, "stale"); assert.equal(health.ok, false);
  assert.ok(assertLineupStatus(health).some((w: string) => /gemini: no successful discovery in the last 30 minutes/.test(w)));
});

dbTest("discovery and enrichment due at the same time both complete, one after the other", async () => {
  await reset();
  const docs = site([{ id: "omega-3-core" }, { id: "omega-3-lite" }]);
  await discoverLineup(P, db, fakeFetch(docs), adapters(fakeAdapter()));
  let release!: () => void, entered!: () => void;
  const gate = new Promise<void>((r) => { release = r; }), started = new Promise<void>((r) => { entered = r; });
  let first = true;
  const slow = (async (input: string | URL | Request, init?: RequestInit) => { if (first) { first = false; entered(); await gate; } return fakeFetch(docs)(input, init); }) as typeof fetch;
  const enrichment = enrichLineup(P, db, slow, adapters(fakeAdapter()));
  await started;
  const discovery = discoverLineup(P, db, fakeFetch(docs), adapters(fakeAdapter()));
  await new Promise((r) => setTimeout(r, 600));
  release();
  const [e, d] = await Promise.all([enrichment, discovery]);
  assert.deepEqual([e.status, e.error, e.updated], ["ok", undefined, 2]);
  assert.equal(d.error, undefined); assert.ok(d.status === "ok" || d.status === "unchanged");
  assert.equal((await lineupHealth(db)).providers.find((p) => p.provider === P)!.status, "current");
});

// ---- Round 2: confirmation, held entries, politeness, publication independence

const SILENT = "Its own page does not state that it is generally available";

dbTest("a listed model its own page does not confirm is held: lineup stored, run and health loud, gates tolerant", async () => {
  await reset();
  const docs = site([{ id: "omega-9-new", name: "Omega 9 New" }, { id: "omega-3-core" }, { id: "omega-3-lite" }]);
  docs.set(`${HOST}/models/omega-9-new`, { status: 200, body: modelPage("omega-9-new", { status: null }) });
  const run = await discoverLineup(P, db, fakeFetch(docs), adapters(fakeAdapter()));
  assert.equal(run.error, `openai ${LINEUP_HOLDS}: omega-9-new: ${SILENT}`);
  await assert.rejects(failOnError(Promise.resolve(run)), (e: Error) => e.message === run.error, "the source shows as failing");
  const state = await stateRow();
  assert.equal(state.error, null, "the lineup itself was read and stored");
  assert.deepEqual((await lineupOf()).entries.map((e) => [e.model.id, e.flagship]), [["omega-3-core", true], ["omega-3-lite", false]]);
  assert.equal(await profileRow("omega-9-new"), undefined, "a held entry gets no profile");
  const health = (await lineupHealth(db)).providers.find((p) => p.provider === P)!;
  assert.equal(health.status, "degraded");
  assert.deepEqual(health.held, [{ id: "omega-9-new", name: "Omega 9 New", reason: SILENT, position: 0, shown: false }]);
  assert.deepEqual(lineupReasons({ providers: [health] }), [`lineup: openai holds omega-9-new: ${SILENT} (listed above the flagship)`]);
  const gate = (h: typeof health) => assertLineupStatus({ providers: ["claude", "gemini"].map((provider) => ({ ...h, provider, held: [] as typeof h.held })).concat(h) });
  // On the provider's first stored lineup nothing guarded the flagship: the release stops.
  assert.equal(health.firstDiscovery, true);
  assert.throws(() => gate(health), /openai: first stored lineup holds omega-9-new: .* listed above the flagship omega-3-core/);
  const warnings = gate({ ...health, firstDiscovery: false });
  assert.ok(warnings.includes(`openai holds omega-9-new: ${SILENT} (listed above the flagship)`), warnings.join("\n"));

  // A missing page holds the model with the fetch error; other models are unaffected.
  docs.delete(`${HOST}/models/omega-9-new`);
  await db.execute(sql`update lineup_documents set fetched_at = now() - interval '3 hours'`);
  const missing = await discoverLineup(P, db, fakeFetch(docs), adapters(fakeAdapter()));
  assert.match(missing.error ?? "", /^openai lineup holds: omega-9-new: Its own page could not confirm it: Official document returned HTTP 404/);
  // Another model's page confirms nothing.
  docs.set(`${HOST}/models/omega-9-new`, { status: 200, body: modelPage("omega-3-core") });
  const wrongPage = await discoverLineup(P, db, fakeFetch(docs), adapters(fakeAdapter()));
  assert.match(wrongPage.error ?? "", /omega-9-new: Its own page could not confirm it: Model page is for another model/);

  // Once the page states preview, the entry is excluded as stated, not held, and everything is quiet.
  docs.set(`${HOST}/models/omega-9-new`, { status: 200, body: modelPage("omega-9-new", { status: "preview" }) });
  await db.execute(sql`update lineup_documents set fetched_at = now() - interval '3 hours'`);
  const stated = await discoverLineup(P, db, fakeFetch(docs), adapters(fakeAdapter()));
  assert.equal(stated.error, undefined);
  const after = (await lineupHealth(db)).providers.find((p) => p.provider === P)!;
  assert.deepEqual(after.held, []); assert.deepEqual(after.excluded.map((e) => [e.id, e.held]), [["omega-9-new", false]]);
  assert.equal(after.status, "current");
  // And once it states general availability, it becomes the flagship with no code change.
  docs.set(`${HOST}/models/omega-9-new`, { status: 200, body: modelPage("omega-9-new") });
  await db.execute(sql`update lineup_documents set fetched_at = now() - interval '3 hours'`);
  await discoverLineup(P, db, fakeFetch(docs), adapters(fakeAdapter()));
  assert.equal((await stateRow()).flagshipId, "omega-9-new");
});

dbTest("a published flagship whose page stops confirming it stays published and first, enriched, and loud", async () => {
  await reset();
  const docs = site([{ id: "omega-3-core", name: "Omega 3 Core" }, { id: "omega-3-lite" }]);
  await discoverLineup(P, db, fakeFetch(docs), adapters(fakeAdapter()));
  assert.equal((await stateRow()).flagshipId, "omega-3-core");
  docs.set(`${HOST}/models/omega-3-core`, { status: 200, body: modelPage("omega-3-core", { status: null }) });
  await db.execute(sql`update lineup_documents set fetched_at = now() - interval '3 hours'`);
  const run = await discoverLineup(P, db, fakeFetch(docs), adapters(fakeAdapter()));
  assert.equal(run.error, `openai ${LINEUP_HOLDS}: omega-3-core: ${SILENT} (still shown)`);
  const state = await stateRow();
  assert.equal(state.error, null);
  assert.equal(state.flagshipId, "omega-3-core", "a sentence this code cannot read never removes the flagship");
  assert.deepEqual((await lineupOf()).entries.map((e) => [e.model.id, e.flagship]), [["omega-3-core", true], ["omega-3-lite", false]]);
  const health = (await lineupHealth(db)).providers.find((p) => p.provider === P)!;
  assert.equal(health.status, "degraded");
  assert.deepEqual(health.held, [{ id: "omega-3-core", name: "Omega 3 Core", reason: SILENT, position: 0, shown: true }]);
  assert.deepEqual(lineupReasons({ providers: [health] }), [`lineup: openai holds omega-3-core: ${SILENT} (still shown)`]);
  const warnings = assertLineupStatus({ providers: ["claude", "gemini"].map((provider) => ({ ...health, provider, held: [] as typeof health.held })).concat(health) });
  assert.ok(warnings.includes(`openai holds omega-3-core: ${SILENT} (still shown)`), warnings.join("\n"));
  // Still enriched: its profile keeps being refreshed while it is shown.
  const before = (await profileRow("omega-3-core")).attemptedAt!;
  await enrichLineup(P, db, fakeFetch(docs), adapters(fakeAdapter()));
  assert.ok((await profileRow("omega-3-core")).attemptedAt! > before);
});

dbTest("the flagship guard keeps the stored lineup and fails the run while an undecided entry is listed above, or at, the would-be flagship", async () => {
  await reset();
  const docs = site([{ id: "omega-3-core" }, { id: "omega-3-lite" }]);
  await discoverLineup(P, db, fakeFetch(docs), adapters(fakeAdapter()));
  const stored = await stateRow();
  // The provider stops listing the flagship and lists an unconfirmed model first.
  const next = site([{ id: "omega-9-new" }, { id: "omega-3-lite" }]);
  next.set(`${HOST}/models/omega-9-new`, { status: 200, body: modelPage("omega-9-new", { status: null }) });
  const run = await discoverLineup(P, db, fakeFetch(next), adapters(fakeAdapter()));
  assert.match(run.error ?? "", /^openai lineup: Flagship would change to omega-3-lite while omega-9-new is listed above it and undecided: /);
  await assert.rejects(failOnError(Promise.resolve(run)), (e: Error) => e.message === run.error);
  const state = await stateRow();
  assert.equal(state.flagshipId, "omega-3-core");
  assert.deepEqual(state.entries, stored.entries);
  assert.deepEqual(state.discoveredAt, stored.discoveredAt);
  assert.match(state.error ?? "", /^Flagship would change/);
  assert.equal((await lineupHealth(db)).providers.find((p) => p.provider === P)!.status, "failed");
  // An unreadable entry that shares the would-be flagship's place counts too.
  const base = fakeAdapter();
  const tied = fakeAdapter({
    discover(doc, seenAt) {
      return { ...base.discover(doc, seenAt), watch: [{ id: "(no model link)", name: null, evidence: [{ kind: "docs-lineup" as const, url: LINEUP, seenAt }], reason: "Row has no model link", position: 0 }] };
    },
  });
  const tie = await discoverLineup(P, db, fakeFetch(site([{ id: "omega-3-lite" }])), adapters(tied));
  assert.match(tie.error ?? "", /^openai lineup: Flagship would change to omega-3-lite while \(no model link\) is listed above it/);
  assert.equal((await stateRow()).flagshipId, "omega-3-core");
  // Once the new entry is decided, the provider's order applies.
  next.set(`${HOST}/models/omega-9-new`, { status: 200, body: modelPage("omega-9-new") });
  const clean = await discoverLineup(P, db, fakeFetch(next), adapters(fakeAdapter()));
  assert.equal(clean.error, undefined);
  assert.equal((await stateRow()).flagshipId, "omega-9-new");
});

dbTest("an unreadable lineup entry is held in health and alerts, safely, and never gets a profile", async () => {
  await reset();
  const docs = site([{ id: "omega-3-core" }, { id: "omega-3-lite" }, { id: "Omega 9 New!" }]);
  const base = fakeAdapter();
  const RLO = String.fromCharCode(0x202e), unsafe = (s: string) => /[\r\n]/.test(s) || s.includes(RLO);
  const odd = `omega-\n<script>${RLO}${"x".repeat(300)}`;
  const adapter = fakeAdapter({
    discover(doc, seenAt) {
      const result = base.discover(doc, seenAt);
      const evidence = [{ kind: "docs-lineup" as const, url: LINEUP, seenAt }];
      return { ...result, watch: [{ id: "(no model link)", name: null, evidence, reason: "Row has no model link" }, { id: odd, name: odd, evidence, reason: "Unrecognized link", position: 1 }] };
    },
  });
  const run = await discoverLineup(P, db, fakeFetch(docs), adapters(adapter));
  const error = run.error ?? "";
  assert.match(error, /^openai lineup holds: /);
  assert.ok(error.includes("(no model link): Listed by the provider, but unreadable: Row has no model link"), error);
  assert.ok(error.includes("Omega 9 New!: Listed by the provider, but its ID or name could not be read"), error);
  assert.match(error, /^[\x20-\x7E]{1,500}$/, "one printable line, bounded");
  const state = await stateRow();
  assert.equal(state.error, null);
  assert.equal(state.flagshipId, "omega-3-core");
  const profiles = await db.select({ id: schema.modelProfiles.modelId }).from(schema.modelProfiles);
  assert.deepEqual(profiles.map((r) => r.id).sort(), ["omega-3-core", "omega-3-lite"]);
  const health = (await lineupHealth(db)).providers.find((p) => p.provider === P)!;
  assert.equal(health.status, "degraded");
  const unlinked = health.held.find((e) => e.id === "(no model link)")!;
  assert.deepEqual(unlinked, { id: "(no model link)", name: "(no model link)", reason: "Listed by the provider, but unreadable: Row has no model link", position: -1, shown: false });
  const long = health.held.find((e) => e.id.startsWith("omega-"))!;
  assert.ok(long.id.length <= 100 && !unsafe(long.id + long.name + long.reason), JSON.stringify(long));
  assert.ok(health.held.some((e) => e.id === "Omega 9 New!"));
  const [reason] = lineupReasons({ providers: [health] });
  assert.equal(reason, "lineup: openai holds (no model link): Listed by the provider, but unreadable: Row has no model link (listed above the flagship) (+2 more)");
  assert.throws(() => assertLineupStatus({ providers: ["claude", "gemini"].map((provider) => ({ ...health, provider, held: [] as typeof health.held })).concat(health) }), /openai: first stored lineup holds \(no model link\)/);
  const later = { ...health, firstDiscovery: false };
  const warnings = assertLineupStatus({ providers: ["claude", "gemini"].map((provider) => ({ ...later, provider, held: [] as typeof later.held })).concat(later) });
  assert.ok(warnings.includes("openai holds (no model link): Listed by the provider, but unreadable: Row has no model link (listed above the flagship)"), warnings.join("\n"));
  assert.ok(warnings.every((w: string) => !unsafe(w)));
  // Stored by hand with a missing position, an entry still reaches health as listed first.
  await db.execute(sql`update lineup_states set excluded = '[{"id":"(no model link)","name":"","reason":"x","held":true}]'::jsonb where provider = ${P}`);
  const bare = { ...(await lineupHealth(db)).providers.find((p) => p.provider === P)!, firstDiscovery: false };
  assert.deepEqual(bare.held.map((e) => e.position), [-1]);
  assert.ok(assertLineupStatus({ providers: ["claude", "gemini"].map((provider) => ({ ...bare, provider, held: [] as typeof bare.held })).concat(bare) }).some((w: string) => w.endsWith("(listed above the flagship)")));
});

dbTest("a held or new candidate's page is asked again on the next run; confirmed models use the cache", async () => {
  await reset();
  const docs = site([{ id: "omega-3-core" }, { id: "omega-3-lite" }, { id: "omega-9-new" }]);
  docs.set(`${HOST}/models/omega-9-new`, { status: 200, body: modelPage("omega-9-new", { status: null }) });
  const first = await discoverLineup(P, db, fakeFetch(docs), adapters(fakeAdapter()));
  assert.match(first.error ?? "", /omega-9-new/);
  const pagesAsked = () => [...new Set(stats.urls.filter((u) => u.startsWith(`${HOST}/models/`)))];
  // The provider fixes the page minutes later: the next run sees it, without re-reading confirmed pages.
  docs.set(`${HOST}/models/omega-9-new`, { status: 200, body: modelPage("omega-9-new") });
  resetStats();
  const second = await discoverLineup(P, db, fakeFetch(docs), adapters(fakeAdapter()));
  assert.equal(second.error, undefined);
  assert.deepEqual(pagesAsked(), [`${HOST}/models/omega-9-new`]);
  assert.deepEqual((await lineupOf()).entries.map((e) => e.model.id), ["omega-3-core", "omega-3-lite", "omega-9-new"]);
  // A newly listed model is asked at once as well; the now-confirmed one comes from the cache.
  const grown = site([{ id: "omega-3-core" }, { id: "omega-3-lite" }, { id: "omega-9-new" }, { id: "omega-9-next" }]);
  resetStats();
  await discoverLineup(P, db, fakeFetch(grown), adapters(fakeAdapter()));
  assert.deepEqual(pagesAsked(), [`${HOST}/models/omega-9-next`]);
  // A shown model that becomes held is asked again on every run while it stays held.
  grown.set(`${HOST}/models/omega-3-lite`, { status: 200, body: modelPage("omega-3-lite", { status: null }) });
  await db.execute(sql`update lineup_documents set fetched_at = now() - interval '3 hours' where url = ${`${HOST}/models/omega-3-lite`}`);
  assert.match((await discoverLineup(P, db, fakeFetch(grown), adapters(fakeAdapter()))).error ?? "", /omega-3-lite: .*\(still shown\)/);
  resetStats();
  await discoverLineup(P, db, fakeFetch(grown), adapters(fakeAdapter()));
  assert.deepEqual(pagesAsked(), [`${HOST}/models/omega-3-lite`]);
});

dbTest("a published model the lineup document now rules out leaves only when its own page, fetched fresh, agrees", async () => {
  await reset();
  const lite = `${HOST}/models/omega-3-lite`;
  const pagesAsked = () => [...new Set(stats.urls.filter((u) => u.startsWith(`${HOST}/models/`)))];
  await discoverLineup(P, db, fakeFetch(site([{ id: "omega-3-core" }, { id: "omega-3-lite" }])), adapters(fakeAdapter()));
  // The lineup document now marks a published model deprecated (a note that may be about
  // something else) and lists a new model it states is special-purpose.
  const marked = site([{ id: "omega-3-core" }, { id: "omega-3-lite", lifecycle: "deprecated" }, { id: "omega-3-speech", kind: "other" }]);
  resetStats();
  const run = await discoverLineup(P, db, fakeFetch(marked), adapters(fakeAdapter()));
  assert.deepEqual(pagesAsked(), [lite], "its page is asked despite a young cache; a new stated-out model's page is not");
  assert.equal(run.error, `openai ${LINEUP_HOLDS}: omega-3-lite: The lineup document now reads as "Provider marks it deprecated", but the model's own page does not say so (still shown)`);
  assert.equal((await stateRow()).flagshipId, "omega-3-core");
  assert.deepEqual((await lineupOf()).entries.map((e) => e.model.id), ["omega-3-core", "omega-3-lite"]);
  // Minutes later its own page says so too: asked again, and only now does it leave.
  marked.set(lite, { status: 200, body: modelPage("omega-3-lite", { status: "deprecated" }) });
  resetStats();
  const gone = await discoverLineup(P, db, fakeFetch(marked), adapters(fakeAdapter()));
  assert.equal(gone.error, undefined);
  assert.deepEqual(pagesAsked(), [lite]);
  const state = await stateRow();
  assert.equal(state.flagshipId, "omega-3-core");
  assert.deepEqual((await lineupOf()).entries.map((e) => e.model.id), ["omega-3-core"]);
  assert.deepEqual((state.excluded as { id: string; held: boolean; reason: string }[]).map((e) => [e.id, e.held, e.reason]), [["omega-3-lite", false, "Provider marks it deprecated"], ["omega-3-speech", false, "Not a general text model"]]);
  assert.ok(await profileRow("omega-3-lite"), "its profile and page stay");
});

dbTest("a still-listed flagship whose own page reads deprecated stays shown and held until the provider delists it or lists a new model", async () => {
  const core = `${HOST}/models/omega-3-core`;
  const start = async () => {
    await reset();
    await discoverLineup(P, db, fakeFetch(site([{ id: "omega-3-core" }, { id: "omega-3-lite" }])), adapters(fakeAdapter()));
    await db.execute(sql`update lineup_documents set fetched_at = now() - interval '3 hours'`);
  };
  const deprecatedCore = (models: Listed[]) => { const s = site(models); s.set(core, { status: 200, body: modelPage("omega-3-core", { status: "deprecated" }) }); return s; };
  await start();
  const run = await discoverLineup(P, db, fakeFetch(deprecatedCore([{ id: "omega-3-core" }, { id: "omega-3-lite" }])), adapters(fakeAdapter()));
  assert.match(run.error ?? "", /^openai lineup holds: omega-3-core: The documents now read as "Provider marks it deprecated" for the flagship, which the provider still lists first; .*\(still shown\)$/);
  const state = await stateRow();
  assert.equal(state.error, null);
  assert.equal(state.flagshipId, "omega-3-core");
  assert.deepEqual((await lineupOf()).entries.map((e) => [e.model.id, e.flagship]), [["omega-3-core", true], ["omega-3-lite", false]]);
  const health = (await lineupHealth(db)).providers.find((p) => p.provider === P)!;
  assert.equal(health.status, "degraded");
  assert.deepEqual(health.held.map((e) => [e.id, e.position, e.shown]), [["omega-3-core", 0, true]]);
  const [reason] = lineupReasons({ providers: [health] });
  assert.ok(reason.startsWith("lineup: openai holds omega-3-core: The documents now read as") && reason.endsWith("(still shown)"), reason);
  // Its own held entry shares the flagship's place but does not count as listed above it,
  // so even a first stored lineup passes the deploy gate, with a warning.
  assert.equal(health.firstDiscovery, true);
  const gate = (h: LineupHealthProvider) => assertLineupStatus({ providers: ["claude", "gemini"].map((provider) => ({ ...h, provider, held: [] as typeof h.held })).concat(h) });
  assert.ok(gate(health).some((w: string) => w.startsWith("openai holds omega-3-core: ") && w.endsWith("(still shown)")));
  // The provider stops listing it: it leaves, and the next model is the flagship.
  const delisted = await discoverLineup(P, db, fakeFetch(deprecatedCore([{ id: "omega-3-lite" }])), adapters(fakeAdapter()));
  assert.equal(delisted.error, undefined);
  assert.equal((await stateRow()).flagshipId, "omega-3-lite");
  // Or the provider lists a new model first: it takes over and the old flagship's own page removes it.
  await start();
  const newer = await discoverLineup(P, db, fakeFetch(deprecatedCore([{ id: "omega-9-new" }, { id: "omega-3-core" }, { id: "omega-3-lite" }])), adapters(fakeAdapter()));
  assert.equal(newer.error, undefined);
  const after = await stateRow();
  assert.equal(after.flagshipId, "omega-9-new");
  assert.deepEqual((after.excluded as { id: string; held: boolean; reason: string }[]).map((e) => [e.id, e.held, e.reason]), [["omega-3-core", false, "Provider marks it deprecated"]]);
});

dbTest("first stored lineup: a held entry above the flagship stops the release; later, or below the flagship, it warns", async () => {
  await reset();
  const docs = site([{ id: "omega-9-new" }, { id: "omega-3-core" }]);
  docs.set(`${HOST}/models/omega-9-new`, { status: 200, body: modelPage("omega-9-new", { status: null }) });
  const run = await discoverLineup(P, db, fakeFetch(docs), adapters(fakeAdapter()));
  assert.equal(run.error, `openai ${LINEUP_HOLDS}: omega-9-new: ${SILENT}`);
  assert.equal((await stateRow()).flagshipId, "omega-3-core", "stored: there is no earlier flagship to keep");
  const healthOf = async () => (await lineupHealth(db)).providers.find((p) => p.provider === P)!;
  const gate = (h: LineupHealthProvider) => assertLineupStatus({ providers: ["claude", "gemini"].map((provider) => ({ ...h, provider, held: [] as typeof h.held })).concat(h) });
  const first = await healthOf();
  assert.equal(first.firstDiscovery, true);
  assert.throws(() => gate(first), /^AssertionError.*openai: first stored lineup holds omega-9-new: .*listed above the flagship omega-3-core/s);
  // Further runs in the same window keep failing the gate: their guard only protects this unproven flagship.
  await discoverLineup(P, db, fakeFetch(docs), adapters(fakeAdapter()));
  const again = await healthOf();
  assert.throws(() => gate(again), /first stored lineup/);
  // Once the lineup is older than one deploy's runs, the same hold warns.
  await db.execute(sql`update model_profiles set first_listed_at = now() - interval '2 hours'`);
  const later = await healthOf();
  assert.equal(later.firstDiscovery, false);
  assert.ok(gate(later).includes(`openai holds omega-9-new: ${SILENT} (listed above the flagship)`));
  // A first lineup whose held entry is listed below the flagship passes with a warning.
  await reset();
  const below = site([{ id: "omega-3-core" }, { id: "omega-9-new" }]);
  below.set(`${HOST}/models/omega-9-new`, { status: 200, body: modelPage("omega-9-new", { status: null }) });
  await discoverLineup(P, db, fakeFetch(below), adapters(fakeAdapter()));
  const fine = await healthOf();
  assert.equal(fine.firstDiscovery, true);
  assert.ok(gate(fine).includes(`openai holds omega-9-new: ${SILENT}`));
  // A held entry at the flagship's own place counts as above it, unless it is the flagship's own held-and-shown entry.
  const at = fine.flagshipPosition!;
  assert.throws(() => gate({ ...fine, held: [{ id: "(no model link)", name: "(no model link)", reason: "Row has no model link", position: at, shown: false }] }), /first stored lineup holds \(no model link\)/);
  assert.ok(gate({ ...fine, held: [{ id: fine.flagshipId!, name: "Core", reason: "x", position: at, shown: true }] }).includes(`openai holds ${fine.flagshipId}: x (still shown)`));
  // Counted as the flagship guard counts: a published model kept shown never is, wherever it sits.
  assert.ok(gate({ ...fine, held: [{ id: "omega-2-classic", name: "Classic", reason: "x", position: -1, shown: true }] }).includes("openai holds omega-2-classic: x (still shown)"));
});

dbTest("a lineup watch entry that links a published model gone from the list keeps it shown in its old place; the flagship stays", async () => {
  await reset();
  const four: Listed[] = [{ id: "omega-3-core" }, { id: "omega-3-lite" }, { id: "omega-3-nano" }, { id: "omega-2-classic", name: "Omega 2 Classic" }];
  await discoverLineup(P, db, fakeFetch(site(four)), adapters(fakeAdapter()));
  assert.equal((await stateRow()).flagshipId, "omega-3-core");
  // The list drops the fourth model while introductory prose above the list still links its page.
  const base = fakeAdapter();
  const prose = fakeAdapter({
    discover(doc, seenAt) {
      return { ...base.discover(doc, seenAt), watch: [{ id: "(link in introduction)", name: null, url: `${HOST}/models/omega-2-classic`, evidence: [{ kind: "docs-lineup" as const, url: LINEUP, seenAt }], reason: "Model link outside the list", position: -1 }] };
    },
  });
  const expected = `openai ${LINEUP_HOLDS}: omega-2-classic: Listed by the provider, but unreadable: Model link outside the list (still shown)`;
  for (let run = 0; run < 2; run++) {
    const result = await discoverLineup(P, db, fakeFetch(site(four.slice(0, 3))), adapters(prose));
    assert.equal(result.error, expected);
    const state = await stateRow();
    assert.equal(state.error, null);
    assert.equal(state.flagshipId, "omega-3-core", "the old model never moves above the listed ones");
    assert.deepEqual((await lineupOf()).entries.map((e) => [e.model.id, e.flagship]), [["omega-3-core", true], ["omega-3-lite", false], ["omega-3-nano", false], ["omega-2-classic", false]]);
  }
  const health = (await lineupHealth(db)).providers.find((p) => p.provider === P)!;
  assert.equal(health.status, "degraded");
  assert.deepEqual(health.held.map((e) => [e.id, e.position, e.shown]), [["omega-2-classic", 3, true]]);
  assert.deepEqual(lineupReasons({ providers: [health] }), [`lineup: openai holds omega-2-classic: Listed by the provider, but unreadable: Model link outside the list (still shown)`]);
  // A published model kept shown is not an unknown above the flagship: even a first lineup passes the gate, with a warning.
  assert.equal(health.firstDiscovery, true);
  const warnings = assertLineupStatus({ providers: ["claude", "gemini"].map((provider) => ({ ...health, provider, held: [] as typeof health.held })).concat(health) });
  assert.ok(warnings.includes("openai holds omega-2-classic: Listed by the provider, but unreadable: Model link outside the list (still shown)"), warnings.join("\n"));
});

dbTest("a highlight-only reading cannot hand the flagship to a model already in the lineup; models still linked further down stay shown and held", async () => {
  await reset();
  const three: Listed[] = [{ id: "omega-3-core" }, { id: "omega-3-lite" }, { id: "omega-3-nano" }];
  await discoverLineup(P, db, fakeFetch(site(three)), adapters(fakeAdapter()));
  const stored = await stateRow();
  assert.equal(stored.flagshipId, "omega-3-core");
  // The current-lineup section now holds a highlight of one model; the page still files all three further down.
  const filed = (ids: string[]) => ids.map((id) => ({ id, url: `${HOST}/models/${id}` }));
  const base = fakeAdapter();
  const alsoListing = fakeAdapter({ discover: (doc, seenAt) => ({ ...base.discover(doc, seenAt), alsoListed: filed(three.map((m) => m.id)) }) });
  const pages = (listed: Listed[], all: Listed[]) => { const s = site(all); s.set(LINEUP, { status: 200, body: lineupDoc(listed) }); return s; };
  await db.execute(sql`update lineup_documents set fetched_at = now() - interval '3 hours'`);
  const pagesAsked = () => [...new Set(stats.urls.filter((u) => u.startsWith(`${HOST}/models/`)))].sort();
  resetStats();
  const highlight = await discoverLineup(P, db, fakeFetch(pages([{ id: "omega-3-lite" }], three)), adapters(alsoListing));
  assert.deepEqual(pagesAsked(), three.map((m) => `${HOST}/models/${m.id}`).sort(), "the still-filed models' own pages are read");
  assert.equal(highlight.error, "openai lineup: Flagship would change to omega-3-lite, which was already in the lineup, while the stored flagship omega-3-core is still listed and undecided");
  const kept = await stateRow();
  assert.equal(kept.flagshipId, "omega-3-core");
  assert.deepEqual(kept.entries, stored.entries);
  assert.deepEqual(kept.discoveredAt, stored.discoveredAt);
  const health = (await lineupHealth(db)).providers.find((p) => p.provider === P)!;
  assert.equal(health.status, "failed");
  assert.match(health.discoveryError ?? "", /^Flagship would change to omega-3-lite, which was already in the lineup/);
  assert.deepEqual(lineupReasons({ providers: [health] }), ["lineup: openai discovery failed"]);
  // A new generation on top of the current section, the three still linked below: four published, the
  // new one first. The older three never pass quietly: they stay shown and are held for a person.
  const all = [{ id: "omega-9-new" }, ...three];
  const grown = await discoverLineup(P, db, fakeFetch(pages([{ id: "omega-9-new" }], all)), adapters(alsoListing));
  assert.ok(grown.error?.startsWith(`openai ${LINEUP_HOLDS}: omega-3-core: ${OLDREASON} (still shown); omega-3-lite: `), grown.error);
  await assert.rejects(failOnError(Promise.resolve(grown)), (e: Error) => e.message === grown.error, "the source shows as failing");
  assert.equal(grown.status, "ok");
  const state = await stateRow();
  assert.equal(state.error, null);
  assert.equal(state.flagshipId, "omega-9-new");
  assert.deepEqual((await lineupOf()).entries.map((e) => [e.model.id, e.flagship]), [["omega-9-new", true], ["omega-3-core", false], ["omega-3-lite", false], ["omega-3-nano", false]]);
  const after = (await lineupHealth(db)).providers.find((p) => p.provider === P)!;
  assert.equal(after.status, "degraded");
  assert.deepEqual(after.held.map((e) => [e.id, e.reason, e.shown]), three.map((m) => [m.id, OLDREASON, true]));
  assert.deepEqual(lineupReasons({ providers: [after] }).filter((r) => r.includes(" holds ")), [`lineup: openai holds omega-3-core: ${OLDREASON} (still shown) (+2 more)`]);
  // The same reading again changes nothing and writes no new lineup, and stays loud.
  const again = await discoverLineup(P, db, fakeFetch(pages([{ id: "omega-9-new" }], all)), adapters(alsoListing));
  assert.deepEqual([again.error, again.status, again.updated], [grown.error, "unchanged", 0]);
});

dbTest("politeness: a steady-state discovery run requests only the lineup documents", async () => {
  await reset();
  const docs = site([{ id: "omega-3-core" }, { id: "omega-3-lite" }, { id: "omega-3-nano" }]);
  resetStats();
  await discoverLineup(P, db, fakeFetch(docs), adapters(fakeAdapter()));
  assert.ok(stats.urls.filter((u) => u.startsWith(`${HOST}/models/`)).length >= 3, "a cold cache reads each page once");
  resetStats();
  const steady = await discoverLineup(P, db, fakeFetch(docs), adapters(fakeAdapter()));
  assert.equal(steady.error, undefined);
  assert.deepEqual(stats.urls.filter((u) => u.startsWith(`${HOST}/models/`)), [], "no model-page requests");
  assert.ok(stats.requests <= 2, `${stats.requests} requests: ${stats.urls.join(", ")}`);
  // A 304 revalidation counts as fresh, so the next run is quiet too.
  await db.execute(sql`update lineup_documents set fetched_at = now() - interval '3 hours'`);
  resetStats();
  await discoverLineup(P, db, fakeFetch(docs), adapters(fakeAdapter()));
  assert.equal(stats.urls.filter((u) => u.startsWith(`${HOST}/models/`)).length, 3, "aged pages are revalidated");
  resetStats();
  await discoverLineup(P, db, fakeFetch(docs), adapters(fakeAdapter()));
  assert.ok(stats.requests <= 2);
});

dbTest("publication does not depend on enrichment: a database error or a NUL byte cannot hold a new model back", async () => {
  await reset();
  await db.execute(sql`create or replace function lineup_test_reject() returns trigger language plpgsql as $$begin raise exception 'enrichment write failure'; end$$`);
  await db.execute(sql`create trigger lineup_test_reject before update on model_profiles for each row execute function lineup_test_reject()`);
  try {
    const run = await discoverLineup(P, db, fakeFetch(site([{ id: "omega-3-core" }])), adapters(fakeAdapter()));
    assert.equal(run.error, undefined); assert.equal(run.status, "ok");
    assert.deepEqual((await lineupOf()).entries.map((e) => e.model.id), ["omega-3-core"]);
    assert.equal((await profileRow("omega-3-core")).attemptedAt, null, "its fields wait for the next enrichment");
    assert.equal((await stateRow()).error, null);
  } finally { await db.execute(sql`drop trigger lineup_test_reject on model_profiles`); }

  await reset();
  const nul = String.fromCharCode(0);
  const docs = site([{ id: "omega-3-core" }]);
  docs.set(`${HOST}/models/omega-3-core`, { status: 200, body: modelPage("omega-3-core").replace("access: Example API", `access: Example${nul} API`) + nul });
  const run = await discoverLineup(P, db, fakeFetch(docs), adapters(fakeAdapter()));
  assert.equal(run.error, undefined);
  const core = (await lineupOf()).entries[0];
  assert.equal(core.model.id, "omega-3-core"); assert.equal(core.profile?.fields.access?.value, "Example API");
  const stored = await db.execute<{ n: number }>(sql`select count(*)::int as n from lineup_documents where url = ${`${HOST}/models/omega-3-core`} and body like '%access: Example API%'`);
  assert.equal(stored.rows[0].n, 1, "the page is stored without the NUL");
});

dbTest("health re-checks stored values and bounds what the public route returns", async () => {
  await reset();
  await discoverLineup(P, db, fakeFetch(site([{ id: "omega-3-core" }])), adapters(fakeAdapter()));
  await db.execute(sql`update model_profiles set fields = jsonb_set(fields, '{pricing,value,input}', '0') where model_id = 'omega-3-core'`);
  const health = (await lineupHealth(db)).providers.find((p) => p.provider === P)!;
  assert.equal(health.models[0].fields.pricing, "pending", "a zero price no longer passes the bounds");
  assert.deepEqual(health.models[0].errors.map((e) => [e.field, e.error]), [["pricing", "Stored value does not pass the current sanity bounds"]]);
  assert.equal(health.status, "degraded");
  assert.equal((await lineupOf()).entries[0].profile?.fields.pricing?.value, null, "pages hide it too");

  const long = "x".repeat(5000);
  const watch = Array.from({ length: 80 }, (_, i) => ({ id: `omega-leak-${i}`, name: long, reason: long, evidence: Array.from({ length: 20 }, () => ({ kind: "page-source", url: `https://elsewhere.example.test/${long}`, seenAt: "2026-12-12T00:00:00Z", note: long })) }));
  const excluded = Array.from({ length: 80 }, (_, i) => ({ id: `omega-old-${i}`, name: long, reason: long, held: false, position: i + 1 }));
  await db.execute(sql`update lineup_states set watch = ${JSON.stringify(watch)}::jsonb, excluded = ${JSON.stringify(excluded)}::jsonb where provider = ${P}`);
  const capped = (await lineupHealth(db)).providers.find((p) => p.provider === P)!;
  assert.equal(capped.watch.length, 50); assert.equal(capped.excluded.length, 50);
  assert.ok(JSON.stringify(capped).length < 100_000, `${JSON.stringify(capped).length} bytes`);
  assert.deepEqual(Object.keys(capped.watch[0].evidence[0]).sort(), ["kind", "url"]);
  assert.ok(capped.watch[0].evidence.length <= 3 && capped.watch[0].name!.length <= 120 && capped.watch[0].reason.length <= 200);
});

test("deploy invoke gate: held entries and field errors warn, discovery failures stop the release", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "lineup-invoke-"));
  const run = (tier: number, sources: { source: string; status: string; error?: string }[]) => {
    const file = path.join(dir, `${tier}-${Math.random()}.json`);
    writeFileSync(file, JSON.stringify({ tier, ok: sources.filter((s) => !s.error).length, err: sources.filter((s) => s.error).length, ms: 1, sources: sources.map((s) => ({ inserted: 0, updated: 0, skipped: 0, ...s })) }));
    // No manifest: a local poller build must not turn this into a source-count check.
    return spawnSync(process.execPath, ["scripts/assert-poller-invoke.mjs", "fn", file], { encoding: "utf8", env: { ...process.env, POLLER_MANIFEST: path.join(dir, "absent.json") } }).status;
  };
  const ok = (source: string) => ({ source, status: "ok" });
  const lineup = ["lineup_claude", "lineup_gemini"].map(ok);
  assert.equal(run(1, [ok("npm_claude_code"), ...lineup, { source: "lineup_openai", status: "error", error: `openai lineup holds: omega-9-new: ${SILENT}` }]), 0);
  assert.equal(run(1, [ok("npm_claude_code"), ...lineup, { source: "lineup_openai", status: "error", error: "openai lineup: Official document returned HTTP 500: https://docs.example-lab.test/models" }]), 0, "a provider outage warns; the lineup-status gate decides");
  assert.equal(run(1, [ok("npm_claude_code"), ...lineup]), 1, "a missing lineup source");
  const enrichment = ["frontier_claude", "frontier_gemini"].map(ok);
  assert.equal(run(3, [ok("docs_release_notes"), ...enrichment, { source: "frontier_openai", status: "error", error: `openai ${FIELD_ERRORS}: omega-3-core: pricing: Unrecognized pricing` }]), 0);
  assert.equal(run(3, [ok("docs_release_notes"), ...enrichment, { source: "frontier_openai", status: "error", error: "openai enrichment: Database publication failed" }]), 0);
  assert.equal(run(3, [ok("docs_release_notes"), ...enrichment.slice(1), { source: "frontier_openai", status: "ok" }]), 1, "a missing enrichment source");
  assert.equal(run(1, ["lineup_claude", "lineup_gemini", "lineup_openai"].map((source) => ({ source, status: "error", error: "no egress" }))), 1, "every source failing is systemic");
});

test("live check: one tag must carry the flagship's ID and the flagship marker", async () => {
  assert.equal(flagshipMarked('<main><article class="card" data-model-id="omega-3.1-core" data-flagship="true"><h2>x</h2></article></main>', "omega-3.1-core"), true);
  assert.equal(flagshipMarked('<article data-flagship="true" style="--c:1" data-model-id="omega-3.1-core">', "omega-3.1-core"), true, "attribute order may vary");
  assert.equal(flagshipMarked('<th data-model-id="omega-3.1-core">x</th><article data-flagship="true" data-model-id="omega-2">', "omega-3.1-core"), false, "the two attributes must be on one tag");
  assert.equal(flagshipMarked('<article data-model-id="omega-3x1-core" data-flagship="true">', "omega-3.1-core"), false, "the ID is matched literally");
  assert.equal(flagshipMarked('<article data-model-id="omega-3.1-core-mini" data-flagship="true">', "omega-3.1-core"), false, "no prefix match");
  assert.equal(flagshipMarked('<article xdata-model-id="omega-3.1-core" data-flagship="true">', "omega-3.1-core"), false);
  assert.equal(flagshipMarked('<article data-model-id="omega-3.1-core" data-flagship="false">', "omega-3.1-core"), false);
  assert.equal(flagshipMarked('<!-- data-model-id="omega-3.1-core" data-flagship="true" -->', "omega-3.1-core"), false, "a comment is not an element");
  for (const hostile of ['.*', 'a"|"b', "omega-3) (", "x".repeat(200), "Omega-3", ""]) assert.throws(() => flagshipMarked('<a data-model-id=".*" data-flagship="true">', hostile), /not a model ID/);
  const started = performance.now();
  flagshipMarked("<".repeat(2_000_000), "omega-3-core"); flagshipMarked("<a " + " data-x".repeat(300_000), "omega-3-core");
  assert.ok(performance.now() - started < 2_000, "linear in the page size");

  const page = ["claude", "openai", "gemini"].map((p) => `<article data-model-id="${p}-top" data-flagship="true"></article>`).join("");
  const fetcher = (health: unknown, html: string) => (async (url: string) => {
    assert.match(url, /[?&]lineup-check=\d+$/, "every request bypasses caches");
    return url.includes("/api/health") ? new Response(JSON.stringify(health)) : new Response(html);
  }) as unknown as typeof fetch;
  const health = { lineup: { providers: ["claude", "openai", "gemini"].map((p) => ({ provider: p, flagshipId: `${p}-top` })) } };
  assert.deepEqual(await liveProblems("https://site.example.test", fetcher(health, page)), []);
  assert.deepEqual(await liveProblems("https://site.example.test", fetcher(health, page.replace("openai-top", "openai-old"))), ['openai: the homepage does not mark flagship openai-top (data-model-id with data-flagship="true")']);
  const hostile = structuredClone(health); hostile.lineup.providers[2].flagshipId = '.*" data-x="';
  assert.match((await liveProblems("https://site.example.test", fetcher(hostile, page)))[0], /^gemini: Flagship ID is not a model ID/);
  assert.deepEqual(await liveProblems("https://site.example.test", fetcher({ ok: false }, page)), ["health: no lineup in /api/health"]);
  assert.deepEqual(await liveProblems("https://site.example.test", fetcher({ lineup: { providers: [] } }, page)).then((p) => p.length), 3);
});
