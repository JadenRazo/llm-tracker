import { cache } from "react";
import { eq, sql } from "drizzle-orm";
import { tryGetDb, type Database } from "@/lib/db";
import { lineupStates, modelProfiles } from "@/lib/db/schema";
import { PROVIDERS, type Provider } from "@/lib/providers";
import { MODEL_ID } from "./rules";
import { boundedField } from "./health";
import { FIELD_NAMES, type DiscoveredModel, type FieldState, type ProfileFields } from "./types";

export interface StoredProfile { fields: ProfileFields; identityError: string | null; attemptedAt: string | null }
export interface LineupEntry { model: DiscoveredModel; profile: StoredProfile | null; flagship: boolean }
export interface ProviderLineup { provider: Provider; entries: LineupEntry[]; discoveredAt: string | null; error: string | null }
export interface ModelPageData {
  provider: Provider; modelId: string; name: string;
  /** The lineup entry, or null when the provider no longer lists the model. */
  model: DiscoveredModel | null;
  profile: StoredProfile;
  firstListedAt: string;
  archived: boolean;
  flagship: boolean;
}

type ProfileRow = typeof modelProfiles.$inferSelect;

function storedProfile(row: Pick<ProfileRow, "fields" | "identityError" | "attemptedAt">): StoredProfile {
  const raw = (row.fields ?? {}) as Record<string, FieldState<unknown> | undefined>, fields: Record<string, FieldState<unknown>> = {};
  for (const name of FIELD_NAMES) { const state = boundedField(name, raw[name]); if (state) fields[name] = state; }
  return { fields: fields as ProfileFields, identityError: row.identityError, attemptedAt: row.attemptedAt?.toISOString() ?? null };
}

const readOnly = <T>(db: Database, run: (tx: Parameters<Parameters<Database["transaction"]>[0]>[0]) => Promise<T>) => db.transaction(async (tx) => {
  await tx.execute(sql`set local statement_timeout = '3s'`);
  return run(tx);
}, { isolationLevel: "repeatable read", accessMode: "read only" });

/**
 * Every provider's published lineup in the provider's order, from one
 * consistent snapshot. null when the database is unavailable: never an empty
 * lineup and never bundled models. A provider not yet discovered has no entries
 * and a null discoveredAt.
 */
export async function readLineup(db: Database | null = tryGetDb()): Promise<ProviderLineup[] | null> {
  if (!db) return null;
  try {
    return await readOnly(db, async (tx) => {
      const states = await tx.select().from(lineupStates);
      const profiles = await tx.select({ provider: modelProfiles.provider, modelId: modelProfiles.modelId, fields: modelProfiles.fields, identityError: modelProfiles.identityError, attemptedAt: modelProfiles.attemptedAt })
        .from(modelProfiles).where(sql`(${modelProfiles.provider}, ${modelProfiles.modelId}) in (select provider, e->>'id' from lineup_states, jsonb_array_elements(entries) e)`);
      return PROVIDERS.map((provider) => {
        const state = states.find((s) => s.provider === provider);
        const entries = (Array.isArray(state?.entries) ? state.entries as DiscoveredModel[] : []).map((model) => {
          const row = profiles.find((p) => p.provider === provider && p.modelId === model.id);
          return { model, profile: row ? storedProfile(row) : null, flagship: model.id === state?.flagshipId };
        });
        return { provider, entries, discoveredAt: state?.discoveredAt?.toISOString() ?? null, error: state?.error ?? null };
      });
    });
  } catch {
    return null;
  }
}

/**
 * One model's page, also for a model the provider no longer lists (archived).
 * null when the database is unavailable; "missing" when no profile exists.
 */
export async function readProfile(modelId: string, db: Database | null = tryGetDb()): Promise<ModelPageData | "missing" | null> {
  if (!db) return null;
  if (!MODEL_ID.test(modelId)) return "missing";
  try {
    return await readOnly(db, async (tx) => {
      const rows = await tx.select().from(modelProfiles).where(eq(modelProfiles.modelId, modelId));
      if (!rows.length) return "missing" as const;
      const states = await tx.select().from(lineupStates);
      const listed = (row: ProfileRow) => {
        const state = states.find((s) => s.provider === row.provider);
        return { state, model: (Array.isArray(state?.entries) ? state.entries as DiscoveredModel[] : []).find((m) => m.id === row.modelId) ?? null };
      };
      // The same ID under two providers is not expected; prefer the one listed now.
      const row = rows.find((r) => listed(r).model) ?? rows.sort((a, b) => (b.attemptedAt?.getTime() ?? 0) - (a.attemptedAt?.getTime() ?? 0))[0];
      const { state, model } = listed(row);
      return {
        provider: row.provider as Provider, modelId: row.modelId, name: model?.name ?? row.name, model, profile: storedProfile(row),
        firstListedAt: row.firstListedAt.toISOString(), archived: !model, flagship: !!model && state?.flagshipId === model.id,
      };
    });
  } catch {
    return null;
  }
}

export const getLineup = cache(() => readLineup());
export const getProfile = cache((modelId: string) => readProfile(modelId));
