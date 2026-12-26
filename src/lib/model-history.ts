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
import { formatDay, usd, type FieldView, type ModelView, type ProfileView } from "@/lib/lineup/view";
import { formatContext, trueCapabilities, type ListedModel } from "@/lib/model-catalog";
import { catalogPrice, officialModelPage, type CatalogModel } from "@/lib/model-directory";
import { PROVIDERS, type Provider } from "@/lib/providers";
import { realDay } from "@/lib/real-day";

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
  /**
   * The provider says that this ID is only another way to reach that model,
   * which is on record itself. Such an entry has its own row and page, because
   * the provider lists the ID, but it is no model and is never counted as one.
   */
  aliasOf: modelId.optional(),
  /** The ID the provider's API takes, when the catalog's `id` is only the address of the provider's page. One of the aliases. */
  apiId: modelId.optional(),
  /** False for a model that was never offered through the provider's API. */
  inApi: z.boolean().default(true),
  /** False when the provider published no API ID; `id` is then only this site's address for the model. */
  idPublished: z.boolean().default(true),
  /** First offered to customers under this ID. Left out only when a catalog row can show its first tracked day instead. */
  released: dayOrMonth.optional(),
  /** The release date comes from an independent source: no dated official notice survives. */
  independentDate: z.boolean().default(false),
  /** The day the provider names for the deprecation, or else the day it announced the shutdown. */
  deprecated: day.optional(),
  /** When requests stop reaching the model; may be in the future. Only a date the provider committed to. */
  retired: day.optional(),
  /** The provider's "not before" date. It never ends a model by itself. */
  earliestShutdown: day.optional(),
  /** The provider calls the model deprecated, or no longer offers it, and gives no date. */
  undated: z.enum(["deprecated", "ended"]).optional(),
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
  /** Who can use the model, when that is not everyone with an API account. */
  access: z.string().max(80).optional(),
  /** The provider removed the model's own page. */
  pageGone: z.boolean().default(false),
  /** The day this entry was read, when that is not the file's day. */
  checkedOn: day.optional(),
  /** Keys into the file's sources. */
  sources: z.array(z.string()).min(1),
}).strict()
  .refine((m) => !m.name || m.released, "a model that stands alone needs a release date")
  .refine((m) => !m.undated || !(m.retired || m.earliestShutdown || (m.undated === "deprecated" && m.deprecated)), "undated contradicts a recorded date")
  .refine((m) => !m.aliasOf || ![m.id, ...(m.aliases ?? [])].includes(m.aliasOf), "an alias points at another model")
  .refine((m) => !m.apiId || (m.idPublished && m.inApi && m.aliases?.includes(m.apiId)), "apiId has to be one of the aliases of a published model")
  .refine((m) => !m.retired || !m.earliestShutdown, "a shutdown date is either fixed or the earliest possible");

export const historyFileSchema = z.object({
  provider: z.enum(PROVIDERS),
  /** The day every entry was last read against its sources. */
  checkedOn: day,
  sources: z.record(z.object({ label: z.string().min(1), url: z.string().url().startsWith("https://") }).strict()),
  models: z.array(entrySchema).min(1),
}).strict();

export interface ModelHistory extends Omit<z.infer<typeof entrySchema>, "name" | "aliases" | "released" | "checkedOn" | "sources"> {
  provider: Provider;
  name: string | null;
  aliases: string[];
  released: string | null;
  sources: { label: string; url: string }[];
  checkedOn: string;
}

/** The files as imported; the test validates these. */
export const HISTORY_FILES: readonly unknown[] = [claude, openai, gemini];

export function loadHistory(file: unknown): ModelHistory[] {
  const parsed = historyFileSchema.safeParse(file);
  // CI rejects an invalid file. If one ever ships, its facts are missing; the pages are not.
  if (!parsed.success) {
    console.error("[model-history] a history file was ignored:", parsed.error.issues[0]?.message);
    return [];
  }
  const { provider, checkedOn, sources, models } = parsed.data;
  return models.map((m) => ({ ...m, provider, checkedOn: m.checkedOn ?? checkedOn, name: m.name ?? null, aliases: m.aliases ?? [], released: m.released ?? null, idPublished: m.inApi && m.idPublished, sources: m.sources.flatMap((key) => (sources[key] ? [sources[key]] : [])) }));
}

export const MODEL_HISTORY: readonly ModelHistory[] = HISTORY_FILES.flatMap(loadHistory);

const byId = new Map<string, ModelHistory>();
for (const entry of MODEL_HISTORY) for (const id of [entry.id, ...entry.aliases]) if (!byId.has(id)) byId.set(id, entry);

/**
 * What is recorded for a model ID, under any ID its provider gave it. Pass the
 * provider whenever it is known: another lab's model may reuse an ID.
 */
export function historyFor(id: string, provider?: Provider): ModelHistory | null {
  const entry = byId.get(id);
  return entry && (!provider || entry.provider === provider) ? entry : null;
}

/** The model ID to show and copy; null when the provider published none. A polled model always has one. */
export const publishedId = (id: string, entry: ModelHistory | null, polled: boolean): string | null => entry?.apiId ?? (polled || !entry || entry.idPublished ? id : null);

/** A recorded model that can be shown without a catalog row. */
export type StandaloneModel = ModelHistory & { name: string; released: string };
const standsAlone = (entry: ModelHistory): entry is StandaloneModel => entry.name !== null && entry.released !== null;

/**
 * Recorded models that none of `known` already covers. A model is covered when
 * any of its IDs is known, or when its ID or name reads the same as a known
 * one: the polled model is then the one to show, never both. A known model that
 * is recorded itself is covered by its ID, so its name says nothing about other
 * entries: two versions may share one name.
 */
export function absentModels(known: readonly { id: string; name: string }[], history: readonly ModelHistory[] = MODEL_HISTORY): StandaloneModel[] {
  const ids = new Set(known.map((m) => m.id));
  const recorded = new Set(history.flatMap((entry) => [entry.id, ...entry.aliases]));
  const keys = new Set(known.flatMap((m) => [canonicalModelKey(m.id), ...(recorded.has(m.id) ? [] : [canonicalModelKey(m.name)])]));
  return history.filter(standsAlone).filter((entry) =>
    ![entry.id, ...entry.aliases].some((id) => ids.has(id)) && !keys.has(canonicalModelKey(entry.id)) && !keys.has(canonicalModelKey(entry.name)));
}

const monthFormat = new Intl.DateTimeFormat("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });
/** "3 Dec 2026", or "Jun 2026" when only the month is known. */
export const formatRelease = (value: string): string => (value.length === 7 ? monthFormat.format(new Date(`${value}-01T00:00:00Z`)) : formatDay(value));

export interface Lifecycle {
  /** Requests still reach the model on the day asked about. */
  available: boolean;
  stage: "current" | "deprecated" | "retiring" | "retired" | "ended" | "never-in-api";
  /** The date behind the stage, when it has one. */
  on: string | null;
}

/** Where a model stands on `today` (YYYY-MM-DD). A future shutdown takes effect by itself. */
export function lifecycle(entry: Pick<ModelHistory, "inApi" | "deprecated" | "retired" | "undated">, today: string): Lifecycle {
  if (!entry.inApi) return { available: false, stage: "never-in-api", on: null };
  if (entry.retired) return entry.retired <= today ? { available: false, stage: "retired", on: entry.retired } : { available: true, stage: "retiring", on: entry.retired };
  if (entry.undated === "ended") return { available: false, stage: "ended", on: null };
  if (entry.undated === "deprecated") return { available: true, stage: "deprecated", on: null };
  if (entry.deprecated && entry.deprecated <= today) return { available: true, stage: "deprecated", on: entry.deprecated };
  return { available: true, stage: "current", on: null };
}

/** What happened on the recorded date: a model recorded without an ID was only announced. A polled ID does not make that day its release. */
export const releaseWord = (entry: ModelHistory, today: string): "Released" | "Announced" =>
  (entry.inApi && !entry.idPublished && lifecycle(entry, today).stage === "current" ? "Announced" : "Released");

/** The lifecycle in a few words for a list; null when there is nothing to say. */
export function lifecycleLabel({ stage, on }: Lifecycle): string | null {
  if (stage === "never-in-api") return "Never in the API";
  if (stage === "ended") return "No longer offered";
  if (!on) return stage === "deprecated" ? "Deprecated" : null;
  return `${stage === "retired" ? "Retired" : stage === "retiring" ? "Shuts down" : "Deprecated"} ${formatDay(on)}`;
}

/** What a list says beside an ID that only points at another model: "Alias of gpt-5.6-sol, deprecated". */
const aliasLabel = (aliasOf: string, state: string | null): string => `Alias of ${aliasOf}${state ? `, ${state[0].toLowerCase()}${state.slice(1)}` : ""}`;

/** The recorded standard price on `today`, or null when none is recorded. `since` is the day an announced change took effect. */
export function recordedPrice(entry: ModelHistory, today: string): { input: number; output: number; since: string | null } | null {
  if (entry.nextPrice && entry.nextPrice.from <= today) return { input: entry.nextPrice.in, output: entry.nextPrice.out, since: entry.nextPrice.from };
  return entry.priceIn !== null && entry.priceOut !== null ? { input: entry.priceIn, output: entry.priceOut, since: null } : null;
}

/** The price of a model without a lineup profile, with the words that say when it applied. */
export interface PagePrice {
  /** USD per 1M tokens; null for a side the catalog does not hold. */
  input: number | null;
  output: number | null;
  text: string;
  /** Follows "price": "when last listed", "on 3 Dec 2026". */
  when: string;
  /** From the recorded entry, so its price conditions apply. */
  recorded: boolean;
}

/**
 * The polled price as it was first recorded, else the recorded one. A polled
 * row that holds only one side stays one-sided: the two may date from different
 * days, so a recorded value never completes it.
 */
export function pagePrice(polled: { pricingIn: string | null; pricingOut: string | null } | null, entry: ModelHistory | null, today: string): PagePrice | null {
  const input = catalogPrice(polled?.pricingIn), output = catalogPrice(polled?.pricingOut);
  if (input || output) return { input: input ? Number(input) : null, output: output ? Number(output) : null, text: `${input ? `$${input}` : "Not reported"} / ${output ? `$${output}` : "not reported"}`, when: "as first recorded", recorded: false };
  const price = entry && recordedPrice(entry, today);
  if (!price) return null;
  const when = !lifecycle(entry, today).available ? "when last listed" : price.since ? `since ${formatDay(price.since)}` : `on ${formatDay(entry.checkedOn)}`;
  return { input: price.input, output: price.output, text: `${usd(price.input)} / ${usd(price.output)}`, when, recorded: true };
}

/** The pages behind a model without a lineup profile: its official page while there is one, then the recorded sources. */
export function recordedSources(model: CatalogModel | null, entry: ModelHistory | null, storedUrl: string | null = null): { official: boolean; sources: { label: string; url: string }[] } {
  // A page the provider's own lineup links to exists, whatever was recorded.
  const page = model && (storedUrl || !entry?.pageGone) ? officialModelPage(model.provider, model.id, storedUrl) : null;
  return { official: !!page, sources: [...(page ? [page] : []), ...(entry?.sources ?? []).filter((source) => source.url !== page?.url)] };
}

const NOT_RECORDED: FieldView = { state: "pending", text: "Not recorded", verifiedAt: null, dated: null, sourceUrl: null, note: null };

/**
 * A model without a lineup profile, in the shape Compare draws: the price,
 * limits, access and dates its own page shows. A value nobody recorded says so,
 * because "pending" would promise a check that never comes. The catalog's
 * capabilities are no full list of inputs, outputs or reasoning controls, so
 * such a field points to the page when the page names one, and gives no value.
 */
export function recordedView(own: { id: string; name: string; provider: Provider }, model: CatalogModel | null, entry: ModelHistory | null, today: string): ModelView {
  const field = (text: string | null | undefined, dated: string | null = null): FieldView => (text ? { ...NOT_RECORDED, state: "recorded", text, dated } : NOT_RECORDED);
  const price = pagePrice(model, entry, today), context = model?.contextWindow ?? entry?.context, longest = model?.maxOutput ?? entry?.maxOutput;
  const side = (value: number | null, name: string, missing: string) => (value === null ? missing : `${usd(value)} ${name}`);
  const next = entry?.nextPrice && entry.nextPrice.from > today ? entry.nextPrice : null;
  const known = [price?.recorded && entry?.priceNote && `${entry.priceNote}.`, next && `From ${formatDay(next.from)}: ${usd(next.in)} input / ${usd(next.out)} output.`].filter(Boolean).join(" ");
  // The catalog holds two rates and no terms, which does not mean that there are none.
  const conditions = price?.recorded ? known || NOT_RECORDED.text : `${known || "Not recorded."} Check the official documentation for other rates.`;
  const pricing = field(price && `${side(price.input, "input", "Input not reported")} / ${side(price.output, "output", "output not reported")} per 1M tokens`, price && `Price ${price.when}${known ? ", with conditions" : ""}`);
  const capabilities = trueCapabilities(model?.capabilities ?? null);
  const listed = (...keys: string[]): FieldView => (keys.some((key) => capabilities.includes(key)) ? { ...NOT_RECORDED, text: "See the model’s page" } : NOT_RECORDED);
  const access = entry && (!entry.inApi ? "Never in the API" : entry.access ?? (publishedId(entry.id, entry, !!model) ? null : "No published API ID"));
  const state = entry && lifecycle(entry, today), stage = state && lifecycleLabel(state);
  const word = entry && releaseWord(entry, today);
  const released = entry?.released && `${stage ? word!.toLowerCase() : word} ${formatRelease(entry.released)}${entry.independentDate ? ", as dated by Epoch AI" : ""}`;
  const earliest = state?.stage === "current" && entry?.earliestShutdown && `may shut down from ${formatDay(entry.earliestShutdown)}`;
  return {
    ...own, tagline: null, url: null, flagship: false,
    fields: { inputs: listed("vision", "audioInput", "pdfs"), outputs: listed("imageGeneration", "imageEditing", "audioGeneration"), context: field(context ? formatContext(context) : null), output: field(longest ? formatContext(longest) : null), reasoning: listed("reasoning", "thinking", "extendedThinking", "adaptiveThinking"), pricing, access: field(access), availability: field([stage, released, earliest].filter(Boolean).join(" · ")) },
    price: { ...pricing, input: price && price.input !== null ? usd(price.input) : null, output: price && price.output !== null ? usd(price.output) : null, conditions: price && conditions },
    values: {
      ...(context && { context: { tokens: context, kind: "context" as const } }), ...(longest && { output: { tokens: longest } }),
      ...(price && price.input !== null && price.output !== null && { pricing: { input: price.input, output: price.output, changes: [], note: conditions } }),
    },
    strengths: [], tradeoffs: [], sources: recordedSources(model, entry).sources, checkedAt: null, counts: { verified: 0, kept: 0, pending: 0 },
  };
}

/**
 * The ID whose page shows a recorded model that has no row under `id`: another
 * of its IDs when the tracker lists that one, else the recorded ID. `id` itself
 * when there is no better page, so following the answer never goes in a circle.
 * `isListed` answers null when it could not look; the result is null when that
 * leaves the page unknown, which is not the same as there being none.
 */
export async function pageIdFor(id: string, entry: ModelHistory, isListed: (id: string) => Promise<boolean | null>): Promise<string | null> {
  let unread = false;
  for (const other of [entry.id, ...entry.aliases]) {
    if (other === id) continue;
    const listed = await isListed(other);
    if (listed) return other;
    if (listed === null) unread = true;
  }
  if (standsAlone(entry)) return entry.id;
  return unread ? null : id;
}

/**
 * An archived profile is no longer checked, so a recorded end is newer than the
 * last status read and takes its place. A model still in its provider's lineup
 * keeps the polled status.
 */
export function withRecordedEnd<T extends ProfileView>(view: T, today: string, entry = historyFor(view.id, view.provider)): T {
  const state = view.archived && entry ? lifecycle(entry, today) : null;
  if (!state || state.available) return view;
  return { ...view, fields: { ...view.fields, availability: { state: "verified", text: lifecycleLabel(state)!, verifiedAt: null, dated: null, sourceUrl: null, note: null } } };
}

type CatalogRow = Pick<Model, "id" | "provider" | "capabilities" | "contextWindow"> & { displayName: string | null; firstSeenAt: Date | null };

/**
 * One provider's catalog as the table shows it: every polled row completed with
 * its recorded dates, then the recorded models no row covers. `stated` holds
 * the release dates read from the current lineup, which win over recorded ones
 * and cover a new model before anyone records it.
 */
export function catalogListing(provider: Provider, rows: readonly CatalogRow[], stated: ReadonlyMap<string, string>, today: string): ListedModel[] {
  // The list has one date column, so a day that was only an announcement says so beside it.
  const announced = (entry: ModelHistory) => (releaseWord(entry, today) === "Announced" ? "Announced" : null);
  const named = (entry: ModelHistory | null, status: string | null) => (entry?.aliasOf ? { aliasOf: entry.aliasOf, status: aliasLabel(entry.aliasOf, status) } : { status });
  const polled = rows.map((row): ListedModel => {
    const entry = historyFor(row.id, provider), state = entry && lifecycle(entry, today), releasedOn = stated.get(row.id);
    return {
      id: row.id, provider: row.provider, displayName: row.displayName ?? row.id, capabilities: row.capabilities, firstSeenAt: row.firstSeenAt,
      contextWindow: row.contextWindow ?? entry?.context ?? null,
      releasedOn: releasedOn ?? entry?.released ?? null,
      available: state?.available ?? true, apiId: publishedId(row.id, entry, true), ...named(entry, state && (lifecycleLabel(state) ?? (releasedOn ? null : announced(entry)))),
    };
  });
  const absent = absentModels(rows.map((row) => ({ id: row.id, name: row.displayName || row.id }))).filter((entry) => entry.provider === provider);
  return [...polled, ...absent.map((entry): ListedModel => {
    const state = lifecycle(entry, today), only = announced(entry);
    return { id: entry.id, provider, displayName: entry.name, capabilities: null, firstSeenAt: null, contextWindow: entry.context, releasedOn: entry.released, available: state.available && !only, apiId: publishedId(entry.id, entry, false), ...named(entry, lifecycleLabel(state) ?? only) };
  })];
}
