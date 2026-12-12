import { inArray, sql } from "drizzle-orm";
import type { Database } from "@/lib/db";
import { lineupStates, modelProfiles } from "@/lib/db/schema";
import { PROVIDERS, type Provider } from "@/lib/providers";
import { fieldDisplay, type FieldDisplay } from "./merge";
import { FIELD_NAMES, fieldSchemas, type DiscoveredModel, type EvidenceKind, type ExcludedEntry, type FieldName, type FieldState, type ProfileFields, type WatchEntry } from "./types";

/** Three scheduled tier-1 runs. */
export const DISCOVERY_MAX_AGE_SECONDS = 30 * 60;
/** A lineup whose oldest profile is this close to its discovery has been stored by one deploy's runs only. */
const FIRST_DISCOVERY_WINDOW_MS = 30 * 60_000;
export type LineupStatus = "current" | "degraded" | "stale" | "failed" | "missing";
const OUT_OF_BOUNDS = "Stored value does not pass the current sanity bounds";
/** Health is public: recorded entries and their text are bounded. */
const MAX_LISTED = 50;
/** Stored text comes from fetched documents: control and format characters go, length is bounded. */
const clip = (value: unknown, max: number) => String(value ?? "").replace(/[\p{Cc}\p{Cf}]/gu, " ").slice(0, max);
/** An entry recorded without a usable position counts as listed first, as the lineup rule treats it. */
const listedAt = (position: unknown) => (typeof position === "number" && Number.isFinite(position) ? position : -1);

/**
 * A stored value that no longer passes its field's sanity bounds (they may
 * have been tightened since it was verified) is pending, never shown.
 */
export function boundedField(name: FieldName, state: FieldState<unknown> | undefined): FieldState<unknown> | undefined {
  if (!state || state.value === null || fieldSchemas[name].safeParse(state.value).success) return state;
  return { value: null, verifiedAt: null, sourceUrl: null, error: state.error ?? OUT_OF_BOUNDS, failedAt: state.failedAt ?? null };
}

export interface LineupHealthModel {
  id: string; name: string;
  fields: Record<FieldName, FieldDisplay>;
  errors: { field: FieldName; error: string; failedAt: string | null; verifiedAt: string | null }[];
}
/** `shown`: held, but still published from an earlier confirmed run. */
export interface HeldEntry { id: string; name: string; reason: string; position: number; shown: boolean }
export interface LineupHealthProvider {
  provider: Provider; flagshipId: string | null; models: LineupHealthModel[];
  discoveredAt: string | null; discoveryAgeSeconds: number | null; discoveryError: string | null;
  /** Listed models left out because their documents do not say enough; each needs a person. */
  held: HeldEntry[];
  /** Position of the flagship in the provider's listing, to tell a held entry listed above it. */
  flagshipPosition: number | null;
  /**
   * The stored lineup is the provider's first: no earlier lineup guarded its
   * flagship. True while every profile of the provider was first listed within
   * 30 minutes of the latest discovery.
   */
  firstDiscovery: boolean;
  excluded: ExcludedEntry[];
  watch: { id: string; name: string | null; reason: string; evidence: { kind: EvidenceKind; url: string }[] }[];
  status: LineupStatus;
}

/**
 * current: discovery succeeded within 30 minutes, holds no listed model back,
 * and every field of every lineup model was verified on its latest attempt.
 * degraded: discovery is current but a listed model is held or a field is
 * pending or kept. stale/failed/missing: discovery.
 */
export async function lineupHealth(db: Database, now = Date.now()): Promise<{ ok: boolean; providers: LineupHealthProvider[] }> {
  const states = await db.select().from(lineupStates);
  const ids = [...new Set(states.flatMap((s) => (Array.isArray(s.entries) ? s.entries as DiscoveredModel[] : []).map((m) => m.id)))];
  const firstListed = await db.select({ provider: modelProfiles.provider, at: sql<Date | string | null>`min(${modelProfiles.firstListedAt})` }).from(modelProfiles).groupBy(modelProfiles.provider);
  const profiles = ids.length ? await db.select({ provider: modelProfiles.provider, modelId: modelProfiles.modelId, fields: modelProfiles.fields }).from(modelProfiles).where(inArray(modelProfiles.modelId, ids)) : [];
  const providers = PROVIDERS.map((provider): LineupHealthProvider => {
    const state = states.find((s) => s.provider === provider);
    const entries = Array.isArray(state?.entries) ? state.entries as DiscoveredModel[] : [];
    const models = entries.map((model): LineupHealthModel => {
      const stored = (profiles.find((p) => p.provider === provider && p.modelId === model.id)?.fields ?? {}) as ProfileFields;
      const fields = new Map(FIELD_NAMES.map((name) => [name, boundedField(name, stored[name] as FieldState<unknown> | undefined)]));
      return {
        id: model.id, name: model.name,
        fields: Object.fromEntries(FIELD_NAMES.map((name) => [name, fieldDisplay(fields.get(name))])) as Record<FieldName, FieldDisplay>,
        errors: FIELD_NAMES.flatMap((field) => {
          const f = fields.get(field);
          return f?.error ? [{ field, error: f.error, failedAt: f.failedAt, verifiedAt: f.verifiedAt }] : [];
        }),
      };
    });
    const excluded = (Array.isArray(state?.excluded) ? state.excluded as ExcludedEntry[] : []).slice(0, MAX_LISTED)
      .map((e) => ({ id: clip(e.id, 100), name: clip(e.name, 120), reason: clip(e.reason, 200), held: e.held === true, position: listedAt(e.position), ...(e.shown === true ? { shown: true as const } : {}) }));
    const watch = (Array.isArray(state?.watch) ? state.watch as WatchEntry[] : []).slice(0, MAX_LISTED).map((w) => ({
      id: clip(w.id, 100), name: w.name === null ? null : clip(w.name, 120), reason: clip(w.reason, 200),
      evidence: (Array.isArray(w.evidence) ? w.evidence : []).slice(0, 3).map((e) => ({ kind: clip(e.kind, 30) as EvidenceKind, url: clip(e.url, 200) })),
    }));
    const held = excluded.filter((e) => e.held).map(({ id, name, reason, position, shown }) => ({ id, name, reason, position, shown: shown === true }));
    const discoveredAt = state?.discoveredAt ?? null;
    const age = discoveredAt ? Math.round((now - discoveredAt.getTime()) / 1000) : null;
    const earliest = firstListed.find((r) => r.provider === provider)?.at;
    const firstDiscovery = discoveredAt !== null && earliest != null && discoveredAt.getTime() - new Date(earliest).getTime() < FIRST_DISCOVERY_WINDOW_MS;
    const status: LineupStatus = !entries.length || age === null ? "missing"
      : state?.error ? "failed"
      : age >= DISCOVERY_MAX_AGE_SECONDS ? "stale"
      : held.length || models.some((m) => Object.values(m.fields).some((d) => d !== "verified")) ? "degraded" : "current";
    return {
      provider, flagshipId: state?.flagshipId ?? null, models, discoveredAt: discoveredAt?.toISOString() ?? null, discoveryAgeSeconds: age,
      discoveryError: state?.error ?? null, held, flagshipPosition: entries.find((m) => m.id === state?.flagshipId)?.position ?? null, firstDiscovery, excluded, watch, status,
    };
  });
  return { ok: providers.every((p) => p.status === "current"), providers };
}

/** Listed at or before the flagship's place (an unreadable entry can share it), other than the flagship's own held-and-shown entry. */
const aboveFlagship = (p: Pick<LineupHealthProvider, "flagshipPosition" | "flagshipId">, e: HeldEntry) =>
  p.flagshipPosition !== null && e.position <= p.flagshipPosition && !(e.shown && e.id === p.flagshipId);
/** "<id>: <reason>", marked when it is still published or the provider lists it above the flagship. */
export const describeHeld = (p: Pick<LineupHealthProvider, "flagshipPosition" | "flagshipId">, e: HeldEntry) =>
  `${e.id}: ${e.reason}${e.shown ? " (still shown)" : ""}${aboveFlagship(p, e) ? " (listed above the flagship)" : ""}`;

/** Compact reasons for each provider that is not current, for /api/health: at most one about held entries and one about fields. */
export function lineupReasons(health: { providers: LineupHealthProvider[] }): string[] {
  const more = (n: number) => (n > 0 ? ` (+${n} more)` : "");
  return health.providers.filter((p) => p.status !== "current").flatMap((p) => {
    if (p.status !== "degraded") return [`lineup: ${p.provider} discovery ${p.status}`];
    const reasons: string[] = [];
    const held = [...p.held].sort((a, b) => Number(aboveFlagship(p, b)) - Number(aboveFlagship(p, a)) || a.position - b.position);
    if (held.length) reasons.push(`lineup: ${p.provider} holds ${describeHeld(p, held[0])}${more(held.length - 1)}`);
    const issues = p.models.flatMap((m) => FIELD_NAMES.filter((f) => m.fields[f] !== "verified").map((f) => `${f} ${m.fields[f]} for ${m.id}`));
    if (issues.length) reasons.push(`lineup: ${p.provider} ${issues[0]}${more(issues.length - 1)}`);
    return reasons;
  });
}
