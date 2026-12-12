// Scheduled discovery (tier 1) and enrichment (tier 3) of each provider's
// lineup. Discovery decides which models are published; enrichment reads each
// model's own page one field at a time. Neither blocks the other: a model is
// published as soon as discovery lists it, with every field pending.

import { and, eq, inArray, sql } from "drizzle-orm";
import { getDb, type Database } from "@/lib/db";
import { lineupDocuments, lineupStates, modelProfiles } from "@/lib/db/schema";
import { PROVIDERS, type Provider } from "@/lib/providers";
import type { RunResult } from "@/lib/poller/runner";
import { documentReader, type DocumentStore, type FetchedDocument, type ReadOptions } from "./fetch";
import { enrichFields } from "./merge";
import { ADAPTERS } from "./providers";
import { MODEL_ID, assertUsableLineup, buildLineup, confirmModels, heldEntries, publishable, statedOut, type Lineup, type PreviousLineup } from "./rules";
import type { DetailContext, DiscoveredModel, DiscoveryResult, Evidence, ExcludedEntry, ProfileFields, ProviderAdapter } from "./types";

export type LineupRunResult = RunResult & { error?: string };
type Adapters = Record<Provider, ProviderAdapter>;
type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Reader = ReturnType<typeof documentReader>;

/**
 * A discovery run that stores a lineup while holding listed models back
 * reports "<provider> lineup holds: <model>: <reason>; ...": the lineup is
 * published, and the source shows as failing until a person resolves it.
 * scripts/assert-poller-invoke.mjs matches the same text.
 */
export const LINEUP_HOLDS = "lineup holds";
/**
 * An enrichment run whose only failures are field errors reports
 * "<provider> enrichment field errors: <model>: <field>: <error>; ...", so the
 * deploy gate can tell them (tolerated, reported) from a failed run.
 * scripts/assert-poller-invoke.mjs matches the same text.
 */
export const FIELD_ERRORS = "enrichment field errors";
/** Discovery and enrichment for one provider share this lock; different providers run in parallel. */
const LOCK_NAMESPACE = 807132;
/** Discovery and enrichment can be due at the same minute; the later one waits instead of skipping. */
const LOCK_WAIT_MS = 30_000;
/** A discovery run reads at most this many never-attempted models so they need not wait for tier 3. */
const NEW_MODELS_PER_DISCOVERY = 2;
/**
 * Discovery reads the own page of a model that the stored lineup published as
 * confirmed from the shared cache while it is younger than this, so a
 * steady-state run requests only the lineup documents. A new or held model's
 * page is asked again on every run, so a fix by the provider shows at once.
 * Enrichment revalidates the same pages every 2 hours; the extra 20 minutes
 * keep a discovery run that fires just before it from revalidating them too.
 */
export const CONFIRMATION_MAX_AGE_MS = 140 * 60_000;
/** A cached document nobody has fetched or revalidated for this long is no longer used. */
const DOCUMENT_RETENTION = "1 day";
const SKIPPED: LineupRunResult = { inserted: 0, updated: 0, skipped: 1, status: "skipped" };

const isDbError = (error: unknown) => error instanceof Error && ("query" in error || error.message.startsWith("Failed query:"));
/** Drizzle errors embed SQL parameters, including complete document bodies: never log them. */
export function diagnostic(error: unknown): string {
  if (isDbError(error)) {
    const cause = (error as Error).cause as { code?: unknown } | undefined;
    const code = typeof cause?.code === "string" && /^[A-Z0-9]{5}$/.test(cause.code) ? ` (${cause.code})` : "";
    return `Database publication failed${code}`;
  }
  return (error instanceof Error ? error.message : "Lineup refresh failed").replace(/[^\x20-\x7E]/g, "?").slice(0, 500);
}

async function tablesReady(db: Database) {
  // Handlers may run briefly before the deployment migration.
  const ready = await db.execute<{ ready: boolean }>(sql`select to_regclass('lineup_states') is not null and to_regclass('model_profiles') is not null and to_regclass('lineup_documents') is not null as ready`);
  return ready.rows[0]?.ready === true;
}

async function acquire(tx: Tx, provider: Provider) {
  const deadline = Date.now() + LOCK_WAIT_MS;
  while (true) {
    const lock = await tx.execute<{ acquired: boolean }>(sql`select pg_try_advisory_xact_lock(${LOCK_NAMESPACE}, ${PROVIDERS.indexOf(provider) + 1}) as acquired`);
    if (lock.rows[0]?.acquired) return true;
    if (Date.now() >= deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

/** The cache, in whichever transaction currently holds the provider's lock. */
function documentStore(current: () => Tx, provider: Provider): DocumentStore {
  return {
    async load(url) {
      const [row] = await current().select().from(lineupDocuments).where(and(eq(lineupDocuments.url, url), eq(lineupDocuments.provider, provider)));
      return row ? { url: row.url, body: row.body, hash: row.hash, etag: row.etag ?? undefined, lastModified: row.lastModified ?? undefined, fetchedAt: row.fetchedAt } : null;
    },
    async save(document) {
      const value = { ...document, provider, fetchedAt: new Date(), etag: document.etag ?? null, lastModified: document.lastModified ?? null };
      await current().insert(lineupDocuments).values(value).onConflictDoUpdate({ target: lineupDocuments.url, set: value });
    },
    async touch(url) {
      await current().update(lineupDocuments).set({ fetchedAt: new Date() }).where(and(eq(lineupDocuments.url, url), eq(lineupDocuments.provider, provider)));
    },
  };
}

/** Fetches each URL once, at most two in flight. A failed document is an Error in the map; a database error aborts the run. */
async function fetchAll(read: Reader, urls: readonly string[], options: ReadOptions | ((url: string) => ReadOptions) = {}) {
  const unique = [...new Set(urls)], out = new Map<string, FetchedDocument | Error>();
  for (let i = 0; i < unique.length; i += 2) {
    const batch = unique.slice(i, i + 2);
    const settled = await Promise.allSettled(batch.map((url) => read(url, typeof options === "function" ? options(url) : options)));
    settled.forEach((result, j) => {
      if (result.status === "rejected" && isDbError(result.reason)) throw result.reason;
      out.set(batch[j], result.status === "fulfilled" ? result.value : new Error(`${diagnostic(result.reason)}: ${batch[j]}`));
    });
  }
  return out;
}

const withHashes = (evidence: Evidence[], docs: Map<string, FetchedDocument | Error>) => evidence.map((e) => {
  const doc = docs.get(e.url);
  return e.hash || !doc || doc instanceof Error ? e : { ...e, hash: doc.hash };
});

/**
 * Key-order-independent JSON (jsonb reorders keys), without sighting times, to tell a changed
 * lineup from a re-read one. Only what is stored counts: `alsoListed` and `carried` are not
 * stored, and what they decide shows in the entries and excluded lists.
 */
function fingerprint(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(fingerprint).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).filter((k) => k !== "seenAt").sort().map((k) => `${JSON.stringify(k)}:${fingerprint((value as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(value ?? null);
}
const lineupFingerprint = (l: Pick<Lineup, "entries" | "excluded" | "watch" | "flagshipId">) => fingerprint([l.entries, l.excluded, l.watch, l.flagshipId]);

/**
 * Enrich the given models in order, as many as the remaining request budget
 * allows; the rest wait for a later run and keep their stored fields. A
 * document that cannot be fetched fails only the fields that read it.
 */
async function enrichModels(tx: Tx, provider: Provider, adapter: ProviderAdapter, read: Reader, models: readonly DiscoveredModel[], options: ReadOptions = {}) {
  if (!models.length) return { enriched: 0, errors: [] as string[] };
  const budget = read.remaining(), planned = new Set<string>();
  const plans: { model: DiscoveredModel; urls: string[]; planError: string | null }[] = [];
  for (const model of models) {
    let urls: string[] = [], planError: string | null = null;
    try { urls = [...new Set(adapter.detailDocuments(model))]; } catch (error) { planError = diagnostic(error); }
    const added = urls.filter((url) => !planned.has(url)).length;
    if (plans.length && planned.size + added > budget) continue;
    urls.forEach((url) => planned.add(url));
    plans.push({ model, urls, planError });
  }
  const docs = await fetchAll(read, [...planned], options);
  const ids = plans.map((p) => p.model.id);
  const rows = await tx.select({ modelId: modelProfiles.modelId, fields: modelProfiles.fields }).from(modelProfiles)
    .where(and(eq(modelProfiles.provider, provider), inArray(modelProfiles.modelId, ids)));
  const errors: string[] = [];
  for (const { model, urls, planError } of plans) {
    const ctx: DetailContext = {
      model,
      doc(url) {
        if (planError) throw new Error(planError);
        const doc = urls.includes(url) ? docs.get(url) : undefined;
        if (!doc) throw new Error(`Document was not fetched for this model: ${url}`);
        if (doc instanceof Error) throw doc;
        return doc.body;
      },
    };
    const now = new Date();
    const previous = (rows.find((r) => r.modelId === model.id)?.fields ?? {}) as ProfileFields;
    const result = enrichFields(adapter, ctx, previous, now.toISOString());
    const sources = urls.map((url) => { const doc = docs.get(url); return { url, hash: doc && !(doc instanceof Error) ? doc.hash : null }; });
    const value = { name: model.name, fields: result.fields as Record<string, unknown>, sources, identityError: result.identityError, attemptedAt: now };
    await tx.insert(modelProfiles).values({ provider, modelId: model.id, ...value })
      .onConflictDoUpdate({ target: [modelProfiles.provider, modelProfiles.modelId], set: value });
    errors.push(...result.errors.map((e) => `${model.id}: ${e}`));
  }
  return { enriched: plans.length, errors };
}

/** At most 500 characters: the head, then as many errors as fit, then "+N more". */
/** Document text in a run error: printable ASCII only, bounded. */
const printable = (text: unknown, max: number) => String(text ?? "").replace(/[^\x20-\x7E]/g, "?").slice(0, max);

function summarize(head: string, errors: readonly string[]): string {
  let out = head, shown = 0;
  for (const error of errors) {
    const rest = errors.length - shown - 1, piece = (shown ? "; " : "") + error;
    if (out.length + piece.length + (rest ? `; +${rest} more`.length : 0) > 500) break;
    out += piece; shown++;
  }
  if (shown < errors.length) out += `${shown ? "; " : ""}+${errors.length - shown} more`;
  return out.slice(0, 500);
}

async function recordDiscoveryFailure(db: Database, provider: Provider, started: Date, message: string) {
  // The failed transaction rolled back; record the attempt in a new one without
  // overwriting a newer completed run.
  try {
    await db.transaction(async (tx) => {
      await tx.execute(sql`set local lock_timeout = '5s'`);
      await tx.execute(sql`set local statement_timeout = '5s'`);
      await tx.insert(lineupStates).values({ provider, attemptedAt: started, error: message })
        .onConflictDoUpdate({ target: lineupStates.provider, set: { attemptedAt: started, error: message }, setWhere: sql`${lineupStates.attemptedAt} is null or ${lineupStates.attemptedAt} <= ${started.toISOString()}::timestamptz` });
    });
  } catch { /* the runner still records the run's error */ }
}

/**
 * The models confirmModels will ask: its own selection (same rule, order and
 * limit), run with a stand-in that only records them, so the pages fetched
 * beforehand are exactly the pages it reads.
 */
function confirmationCandidates(result: DiscoveryResult, previous: PreviousLineup | null, allowed: (url: string) => boolean): DiscoveredModel[] {
  const asked: DiscoveredModel[] = [];
  confirmModels({ confirm: ({ model }) => { asked.push(model); return { lifecycle: "unknown", modelClass: "unknown" }; } }, result, () => "", previous);
  // An entry the lineup rule watches or holds without reading its page is never confirmed, so its page is not fetched.
  return asked.filter((model) => model.name.trim() && publishable(model.evidence, allowed) && allowed(model.url));
}

/**
 * Tier 1. Read the provider's lineup, confirm each listed model on its own
 * page, and publish the lineup when it is usable. A failed or unusable read
 * keeps the stored lineup and records the error. Listed models held back
 * because their documents do not say enough make the run report an error,
 * though the lineup is stored. Publication commits on its own; up to two new
 * models are then enriched in a separate transaction that cannot undo it.
 * Profiles are never deleted.
 */
export async function discoverLineup(provider: Provider, db: Database = getDb(), fetcher: typeof fetch = fetch, adapters: Adapters = ADAPTERS): Promise<LineupRunResult> {
  const started = new Date();
  if (!(await tablesReady(db))) return SKIPPED;
  const adapter = adapters[provider];
  let current: Tx | null = null;
  // One request budget and deadline for the whole run, across both transactions.
  const read = documentReader(adapter.allowed, documentStore(() => current!, provider), fetcher);
  let outcome: LineupRunResult & { fresh?: DiscoveredModel[] };
  try {
    outcome = await db.transaction(async (tx) => {
      current = tx;
      await tx.execute(sql`set local statement_timeout = '5s'`);
      if (!(await acquire(tx, provider))) return SKIPPED;
      const [state] = await tx.select().from(lineupStates).where(eq(lineupStates.provider, provider));
      if (state?.attemptedAt && state.attemptedAt > started) return { inserted: 0, updated: 0, skipped: 0, status: "unchanged" } satisfies LineupRunResult;
      const seen = new Date();
      const previous: PreviousLineup | null = state?.discoveredAt && Array.isArray(state.entries) ? { entries: state.entries as DiscoveredModel[], flagshipId: state.flagshipId } : null;
      // Models the stored lineup published as confirmed (not held) may reuse a recent page.
      const heldBefore = new Set((Array.isArray(state?.excluded) ? state.excluded as ExcludedEntry[] : []).filter((e) => e?.held).map((e) => e.id));
      const settled = new Set((previous?.entries ?? []).map((m) => m.id).filter((id) => !heldBefore.has(id)));
      let lineup: Lineup;
      try {
        const docs = await fetchAll(read, [...adapter.discoveryDocuments, ...(adapter.optionalDiscoveryDocuments ?? [])]);
        for (const url of adapter.discoveryDocuments) { const doc = docs.get(url); if (doc instanceof Error) throw doc; }
        const result = adapter.discover((url) => {
          const doc = docs.get(url);
          if (doc === undefined) throw new Error(`Not a discovery document: ${url}`);
          return doc instanceof Error ? null : doc.body;
        }, seen.toISOString());
        const pageUrls: string[] = [], recheck = new Set<string>();
        for (const model of confirmationCandidates(result, previous, adapter.allowed)) {
          let urls: string[];
          try { urls = adapter.confirmationDocuments(model); } catch { continue; }
          pageUrls.push(...urls);
          // A published model that the lineup document now rules out leaves only if its own page
          // says so today, so that page is asked again as well.
          if (!settled.has(model.id) || statedOut(model)) urls.forEach((url) => recheck.add(url));
        }
        // A page shared with such a model is asked again too.
        const pages = await fetchAll(read, pageUrls, (url) => (recheck.has(url) ? {} : { maxAgeMs: CONFIRMATION_MAX_AGE_MS }));
        // A page that could not be fetched holds back only the models that read it.
        const confirmed = confirmModels(adapter, result, (url) => {
          const page = pages.get(url);
          if (!page) throw new Error(`Document was not fetched: ${url}`);
          if (page instanceof Error) throw page;
          return page.body;
        }, previous);
        const fetched = new Map([...docs, ...pages]);
        // Everything else in the result (alsoListed) reaches the rule unchanged.
        lineup = buildLineup({
          ...result,
          models: result.models.map((m) => ({ ...m, evidence: withHashes(m.evidence, fetched) })),
          watch: result.watch.map((w) => ({ ...w, evidence: withHashes(w.evidence, fetched) })),
        }, adapter.allowed, confirmed, previous);
        // Includes the flagship guard: a throw keeps the stored lineup like any other failed read.
        assertUsableLineup(lineup, previous);
      } catch (error) {
        if (isDbError(error)) throw error;
        const message = diagnostic(error);
        await tx.insert(lineupStates).values({ provider, attemptedAt: started, error: message })
          .onConflictDoUpdate({ target: lineupStates.provider, set: { attemptedAt: started, error: message } });
        return { inserted: 0, updated: 0, skipped: 0, error: `${provider} lineup: ${message}` } satisfies LineupRunResult;
      }
      const changed = !state?.discoveredAt || lineupFingerprint({ entries: state.entries as DiscoveredModel[], excluded: state.excluded as Lineup["excluded"], watch: state.watch as Lineup["watch"], flagshipId: state.flagshipId }) !== lineupFingerprint(lineup);
      const published = { entries: lineup.entries, excluded: lineup.excluded, watch: lineup.watch, flagshipId: lineup.flagshipId, discoveredAt: seen, attemptedAt: started, error: null };
      await tx.insert(lineupStates).values({ provider, ...published }).onConflictDoUpdate({ target: lineupStates.provider, set: published });
      // Profiles exist only for published models; a held entry, whatever its ID, never gets one.
      const publishedModels = lineup.entries.filter((m) => MODEL_ID.test(m.id));
      const ids = publishedModels.map((m) => m.id);
      const existing = await tx.select({ modelId: modelProfiles.modelId, attemptedAt: modelProfiles.attemptedAt }).from(modelProfiles)
        .where(and(eq(modelProfiles.provider, provider), inArray(modelProfiles.modelId, ids)));
      const known = new Set(existing.map((r) => r.modelId));
      const added = publishedModels.filter((m) => !known.has(m.id));
      if (added.length) await tx.insert(modelProfiles).values(added.map((m) => ({ provider, modelId: m.id, name: m.name }))).onConflictDoNothing();
      for (const m of publishedModels.filter((e) => known.has(e.id))) {
        await tx.update(modelProfiles).set({ name: m.name }).where(and(eq(modelProfiles.provider, provider), eq(modelProfiles.modelId, m.id), sql`${modelProfiles.name} is distinct from ${m.name}`));
      }
      const held = heldEntries(lineup);
      return {
        inserted: added.length, updated: changed ? 1 : 0, skipped: 0, status: changed || added.length ? "ok" : "unchanged",
        ...(held.length ? { error: summarize(`${provider} ${LINEUP_HOLDS}: `, held.map((e) => `${printable(e.id, 100)}: ${printable(e.reason, 200)}${e.shown ? " (still shown)" : ""}`)) } : {}),
        fresh: publishedModels.filter((m) => !existing.find((r) => r.modelId === m.id)?.attemptedAt).slice(0, NEW_MODELS_PER_DISCOVERY),
      } satisfies LineupRunResult & { fresh: DiscoveredModel[] };
    });
  } catch (error) {
    const message = diagnostic(error);
    await recordDiscoveryFailure(db, provider, started, message);
    return { inserted: 0, updated: 0, skipped: 0, error: `${provider} lineup: ${message}` };
  }
  const { fresh = [], ...result } = outcome;
  // A cold cache can spend the whole budget confirming pages; new fields then wait for tier 3.
  if (fresh.length && read.remaining() > 0 && !read.expired()) {
    // The lineup is committed. Nothing here can roll it back: a failure leaves
    // these fields pending for the tier-3 enrichment run, which reports them.
    try {
      const enriched = await db.transaction(async (tx) => {
        current = tx;
        await tx.execute(sql`set local statement_timeout = '5s'`);
        if (!(await acquire(tx, provider))) return 0;
        const attempted = new Set((await tx.select({ modelId: modelProfiles.modelId }).from(modelProfiles)
          .where(and(eq(modelProfiles.provider, provider), inArray(modelProfiles.modelId, fresh.map((m) => m.id)), sql`${modelProfiles.attemptedAt} is not null`))).map((r) => r.modelId));
        // The model's page was just read for confirmation; reuse it from the cache.
        return (await enrichModels(tx, provider, adapter, read, fresh.filter((m) => !attempted.has(m.id)), { maxAgeMs: CONFIRMATION_MAX_AGE_MS })).enriched;
      });
      result.updated += enriched;
      if (enriched && result.status === "unchanged") result.status = "ok";
    } catch (error) {
      console.error(JSON.stringify({ level: "error", msg: "new-model enrichment failed", provider, error: diagnostic(error) }));
    }
  }
  return result;
}

/**
 * Tier 3. Re-read every field of every stored lineup model, oldest attempt
 * first, within the request budget. The result carries an error when any field
 * of any model failed; what is written is still the per-field result.
 */
export async function enrichLineup(provider: Provider, db: Database = getDb(), fetcher: typeof fetch = fetch, adapters: Adapters = ADAPTERS): Promise<LineupRunResult> {
  const started = new Date();
  if (!(await tablesReady(db))) return SKIPPED;
  const adapter = adapters[provider];
  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`set local statement_timeout = '5s'`);
      if (!(await acquire(tx, provider))) return SKIPPED;
      const [state] = await tx.select().from(lineupStates).where(eq(lineupStates.provider, provider));
      const entries = Array.isArray(state?.entries) ? state.entries as DiscoveredModel[] : [];
      if (!entries.length) return SKIPPED;
      const attempts = new Map((await tx.select({ modelId: modelProfiles.modelId, attemptedAt: modelProfiles.attemptedAt }).from(modelProfiles)
        .where(and(eq(modelProfiles.provider, provider), inArray(modelProfiles.modelId, entries.map((m) => m.id))))).map((r) => [r.modelId, r.attemptedAt?.getTime() ?? null]));
      if (entries.every((m) => (attempts.get(m.id) ?? -Infinity) > started.getTime())) return { inserted: 0, updated: 0, skipped: 0, status: "unchanged" } satisfies LineupRunResult;
      const order = [...entries].sort((a, b) => (attempts.get(a.id) ?? -Infinity) - (attempts.get(b.id) ?? -Infinity) || a.position - b.position);
      const read = documentReader(adapter.allowed, documentStore(() => tx, provider), fetcher);
      const { enriched, errors } = await enrichModels(tx, provider, adapter, read, order);
      // Every run fetches or revalidates the documents it uses, so an old copy is one nobody uses any more.
      await tx.execute(sql`delete from lineup_documents where provider = ${provider} and fetched_at < now() - ${DOCUMENT_RETENTION}::interval`);
      return { inserted: 0, updated: enriched, skipped: 0, status: "ok", ...(errors.length ? { error: summarize(`${provider} ${FIELD_ERRORS}: `, errors) } : {}) } satisfies LineupRunResult;
    });
  } catch (error) {
    return { inserted: 0, updated: 0, skipped: 0, error: `${provider} enrichment: ${diagnostic(error)}` };
  }
}

/** For the registry: the runner records a run as failed only when it throws. */
export async function failOnError(run: Promise<LineupRunResult>): Promise<RunResult> {
  const result = await run;
  if (result.error) throw new Error(result.error);
  return result;
}
