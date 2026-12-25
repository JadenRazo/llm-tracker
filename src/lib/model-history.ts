// Release and retirement facts the pollers cannot recover.
//
// The catalog starts when this tracker began polling, so a model released
// before that has the wrong "first tracked" date, and a model retired before
// that has no row at all. content/model-history/ holds those facts, each with
// the official page it was read from. It is merged in when a page is read and
// never written to the database: old models would otherwise look newly
// discovered, and the catalog pollers would re-read their dead pages for ever.
//
// A polled value always wins over a recorded one. See docs/model-history.md.

import { z } from "zod";
import claude from "../../content/model-history/claude.json";
import gemini from "../../content/model-history/gemini.json";
import openai from "../../content/model-history/openai.json";
import { canonicalModelKey } from "@/lib/benchmarks/identity";
import type { Model } from "@/lib/db/schema";
import { formatDay } from "@/lib/lineup/view";
import type { ListedModel } from "@/lib/model-catalog";
import { PROVIDERS, type Provider } from "@/lib/providers";

const realDay = (value: string) => !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().startsWith(value);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(realDay);
/** A provider that states only the month is recorded as the month. */
const dayOrMonth = z.string().regex(/^\d{4}-\d{2}(-\d{2})?$/).refine(realDay);
const modelId = z.string().regex(/^[a-z0-9][a-z0-9._-]{1,99}$/);
const tokens = z.number().int().positive().nullable();
const usdPerMillion = z.number().positive().nullable();

const entrySchema = z.object({
  id: modelId,
  /** Present only when the entry can stand alone; without it, it only completes a catalog row. */
  name: z.string().min(1).max(100).optional(),
  /** Other IDs the provider gave the same model. */
  aliases: z.array(modelId).optional(),
  /** False for a model that was never offered through the provider's API. */
  inApi: z.boolean().default(true),
  /** First offered to customers under this ID. */
  released: dayOrMonth,
  /** The release date comes from an independent source: no dated official notice survives. */
  independentDate: z.boolean().default(false),
  /** When the provider announced the retirement. */
  deprecated: day.optional(),
  /** When requests stop reaching the model; may be in the future. */
  retired: day.optional(),
  /** The replacement the provider named. */
  replacement: modelId.optional(),
  context: tokens.default(null),
  maxOutput: tokens.default(null),
  /** Standard USD price per 1M tokens: the last one listed, or the one listed on checkedOn. */
  priceIn: usdPerMillion.default(null),
  priceOut: usdPerMillion.default(null),
  priceNote: z.string().max(120).optional(),
  nextPrice: z.object({ from: day, in: z.number().positive(), out: z.number().positive() }).strict().optional(),
  note: z.string().max(300).optional(),
  /** Keys into the file's sources. */
  sources: z.array(z.string()).min(1),
}).strict();

export const historyFileSchema = z.object({
  provider: z.enum(PROVIDERS),
  /** The day every entry was last read against its sources. */
  checkedOn: day,
  sources: z.record(z.object({ label: z.string().min(1), url: z.string().url().startsWith("https://") }).strict()),
  models: z.array(entrySchema).min(1),
}).strict();

export interface ModelHistory extends Omit<z.infer<typeof entrySchema>, "name" | "aliases" | "sources"> {
  provider: Provider;
  name: string | null;
  aliases: string[];
  sources: { label: string; url: string }[];
  checkedOn: string;
}

/** The files as imported; the test validates these. */
export const HISTORY_FILES: readonly unknown[] = [claude, openai, gemini];

function load(file: unknown): ModelHistory[] {
  const parsed = historyFileSchema.safeParse(file);
  // CI rejects an invalid file. If one ever ships, its facts are missing; the pages are not.
  if (!parsed.success) {
    console.error("[model-history] a history file was ignored:", parsed.error.issues[0]?.message);
    return [];
  }
  const { provider, checkedOn, sources, models } = parsed.data;
  return models.map((m) => ({ ...m, provider, checkedOn, name: m.name ?? null, aliases: m.aliases ?? [], sources: m.sources.flatMap((key) => (sources[key] ? [sources[key]] : [])) }));
}

export const MODEL_HISTORY: readonly ModelHistory[] = HISTORY_FILES.flatMap(load);

const byId = new Map<string, ModelHistory>();
for (const entry of MODEL_HISTORY) for (const id of [entry.id, ...entry.aliases]) if (!byId.has(id)) byId.set(id, entry);

/** What is recorded for a model ID, under any ID its provider gave it. */
export const historyFor = (id: string): ModelHistory | null => byId.get(id) ?? null;

/**
 * Recorded models that none of `known` already covers. A model is covered when
 * any of its IDs is known, or when its ID or name reads the same as a known
 * one: the polled model is then the one to show, never both.
 */
export function absentModels(known: readonly { id: string; name: string }[], history: readonly ModelHistory[] = MODEL_HISTORY): (ModelHistory & { name: string })[] {
  const ids = new Set(known.map((m) => m.id));
  const keys = new Set(known.flatMap((m) => [canonicalModelKey(m.id), canonicalModelKey(m.name)]));
  return history.filter((entry): entry is ModelHistory & { name: string } =>
    entry.name !== null && ![entry.id, ...entry.aliases].some((id) => ids.has(id)) && !keys.has(canonicalModelKey(entry.id)) && !keys.has(canonicalModelKey(entry.name)));
}

const monthFormat = new Intl.DateTimeFormat("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });
/** "3 Dec 2026", or "Jun 2026" when only the month is known. */
export const formatRelease = (value: string): string => (value.length === 7 ? monthFormat.format(new Date(`${value}-01T00:00:00Z`)) : formatDay(value));

export interface Lifecycle {
  /** Requests still reach the model on the day asked about. */
  available: boolean;
  stage: "current" | "deprecated" | "retiring" | "retired" | "never-in-api";
  /** The date behind the stage, when it has one. */
  on: string | null;
}

/** Where a model stands on `today` (YYYY-MM-DD). A future shutdown takes effect by itself. */
export function lifecycle(entry: Pick<ModelHistory, "inApi" | "deprecated" | "retired">, today: string): Lifecycle {
  if (!entry.inApi) return { available: false, stage: "never-in-api", on: null };
  if (entry.retired) return entry.retired <= today ? { available: false, stage: "retired", on: entry.retired } : { available: true, stage: "retiring", on: entry.retired };
  if (entry.deprecated && entry.deprecated <= today) return { available: true, stage: "deprecated", on: entry.deprecated };
  return { available: true, stage: "current", on: null };
}

/** The lifecycle in a few words for a list; null when there is nothing to say. */
export function lifecycleLabel({ stage, on }: Lifecycle): string | null {
  if (stage === "never-in-api") return "Never in the API";
  if (!on) return null;
  return `${stage === "retired" ? "Retired" : stage === "retiring" ? "Shuts down" : "Deprecated"} ${formatDay(on)}`;
}

/** The recorded standard price on `today`, or null when none is recorded. */
export function recordedPrice(entry: ModelHistory, today: string): { input: number; output: number } | null {
  if (entry.nextPrice && entry.nextPrice.from <= today) return { input: entry.nextPrice.in, output: entry.nextPrice.out };
  return entry.priceIn !== null && entry.priceOut !== null ? { input: entry.priceIn, output: entry.priceOut } : null;
}

/**
 * One provider's catalog as the table shows it: every polled row completed with
 * its recorded dates, then the recorded models no row covers. `stated` holds
 * the release dates read from the current lineup, which win over recorded ones
 * and cover a new model before anyone records it.
 */
export function catalogListing(provider: Provider, rows: readonly Model[], stated: ReadonlyMap<string, string>, today: string): ListedModel[] {
  const polled = rows.map((row): ListedModel => {
    const entry = historyFor(row.id), state = entry && lifecycle(entry, today);
    return {
      id: row.id, provider: row.provider, displayName: row.displayName, capabilities: row.capabilities, firstSeenAt: row.firstSeenAt,
      contextWindow: row.contextWindow ?? entry?.context ?? null,
      releasedOn: stated.get(row.id) ?? entry?.released ?? null,
      available: state?.available ?? true, inApi: entry?.inApi ?? true, status: state && lifecycleLabel(state),
    };
  });
  const absent = absentModels(rows.map((row) => ({ id: row.id, name: row.displayName || row.id }))).filter((entry) => entry.provider === provider);
  return [...polled, ...absent.map((entry): ListedModel => {
    const state = lifecycle(entry, today);
    return { id: entry.id, provider, displayName: entry.name, capabilities: null, firstSeenAt: null, contextWindow: entry.context, releasedOn: entry.released, available: state.available, inApi: entry.inApi, status: lifecycleLabel(state) };
  })];
}
