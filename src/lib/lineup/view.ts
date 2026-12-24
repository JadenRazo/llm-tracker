// What the pages render from the stored lineups and profiles. Pure: no
// database and no React. Every visible value comes from one field state: a
// field that was never verified reads "Pending verification", a field whose
// latest check failed shows its last verified value with that value's own
// date. Nothing here names a model, a family or a naming pattern; names,
// taglines and notes come from the provider's documents and are plain text.

import type { Provider } from "@/lib/providers";
import { PROVIDERS } from "@/lib/providers";
import { fieldDisplay, type FieldDisplay } from "./merge";
import { ADAPTERS } from "./providers";
import type { LineupEntry, ModelPageData, ProviderLineup } from "./read";
import { MODEL_ID, publishable } from "./rules";
import { FIELD_NAMES, type DiscoveredModel, type FieldName, type FieldState, type FieldValues, type ProfileFields } from "./types";

export const PENDING_TEXT = "Pending verification";
export const KEPT_NOTE = "The latest check could not confirm it.";

export interface FieldView {
  state: FieldDisplay;
  /** The value as text, or exactly PENDING_TEXT. */
  text: string;
  verifiedAt: string | null;
  /** "verified 3 Dec 2026", for a caption or tooltip; null when pending. */
  dated: string | null;
  /** The official document the value was read from, when it passes the provider's allowlist. */
  sourceUrl: string | null;
  /** Set only for a kept value. The field's error text is never shown to visitors (see /api/health). */
  note: string | null;
}
export interface PriceView extends FieldView {
  /** "$8", or "From $0.10" when the provider states a floor; null when pending. */
  input: string | null;
  output: string | null;
  /** Long-context rates, published schedule and the provider's conditions, as stated. */
  conditions: string | null;
  /** One short line for a card; null when pending. */
  cardNote: string | null;
}
export interface ModelView {
  id: string; name: string; provider: Provider;
  /** The provider's own one-line description, when its lineup has one. */
  tagline: string | null;
  /** The official page of the model; null when the provider no longer lists it. */
  url: string | null;
  flagship: boolean;
  fields: Record<FieldName, FieldView>;
  price: PriceView;
  /** Verified or kept values only; a pending field is absent. */
  values: Partial<FieldValues>;
  /** Sentences built from verified or kept values only. */
  strengths: string[];
  tradeoffs: string[];
  /** Official documents behind the shown values, the model page first. */
  sources: { label: string; url: string }[];
  /** The latest verification of any field. */
  checkedAt: string | null;
  counts: Record<FieldDisplay, number>;
}
export interface ProviderView {
  provider: Provider;
  /** "unavailable": no usable stored lineup or flagship; render the unavailable state, never an empty card. */
  status: "listed" | "unavailable";
  flagship: ModelView | null;
  /** The rest of the lineup, in the provider's order. */
  others: ModelView[];
  discoveredAt: string | null;
  /** The latest discovery attempt failed; the stored lineup is as of discoveredAt. */
  discoveryFailed: boolean;
}
export interface ProfileView extends ModelView { archived: boolean; firstListedAt: string }

// ---- Formatting -------------------------------------------------------------

const dayFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
/** "3 Dec 2026". An ISO timestamp or a YYYY-MM-DD day. */
export function formatDay(iso: string): string {
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso}T00:00:00Z` : iso);
  return Number.isNaN(date.getTime()) ? iso : dayFormat.format(date);
}
const count = (n: number) => n.toLocaleString("en-US");
const tokens = (n: number) => `${count(n)} tokens`;
/** 272K, 1M; anything that is not a whole thousand or million is written out. */
export function compactTokens(n: number): string {
  if (n >= 1_000_000 && n % 1_000_000 === 0) return `${n / 1_000_000}M`;
  if (n < 1_000_000 && n % 1_000 === 0) return `${n / 1_000}K`;
  return count(n);
}
/** "$8", "$0.10", "$0.075": the stated rate, written with cents when it has a fraction. */
export const usd = (n: number) => "$" + n.toLocaleString("en-US", { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 6 });
const multiplier = (n: number) => `${n.toLocaleString("en-US", { maximumFractionDigits: 6 })}x`;
const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const joinAnd = (items: string[]) => items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;

const MODALITY: Record<FieldValues["inputs"][number], string> = { text: "text", image: "images", audio: "audio", video: "video", pdf: "PDF", document: "documents" };
const modalities = (list: FieldValues["inputs"]) => capitalize(list.map((m) => MODALITY[m]).join(", "));
const CONTEXT_KIND: Record<FieldValues["context"]["kind"], string> = { context: "", total: " · total context", input: " · input limit", shared: " · shared by input and output" };
const STATUS: Record<FieldValues["availability"]["status"], string> = { active: "Available", preview: "Preview", deprecated: "Deprecated" };

/** The rates in effect on `asOf` (YYYY-MM-DD) under the published schedule. */
export function ratesOn(pricing: FieldValues["pricing"], asOf: string): { input: number; output: number } {
  const change = pricing.changes.filter((c) => c.effectiveAt <= asOf).at(-1);
  return change ? { input: change.input, output: change.output } : { input: pricing.input, output: pricing.output };
}
/** Long-context pricing as published: dollars stay dollars, multipliers stay multipliers. */
export function longContextText(lc: NonNullable<FieldValues["pricing"]["longContext"]>): string {
  const above = `above ${compactTokens(lc.above)} tokens`;
  if (lc.input !== undefined && lc.output !== undefined) return `${usd(lc.input)} input and ${usd(lc.output)} output ${above}`;
  return `${multiplier(lc.inputMultiplier!)} input and ${multiplier(lc.outputMultiplier!)} output ${above}`;
}

const FORMAT: { [K in Exclude<FieldName, "pricing">]: (v: FieldValues[K]) => string } = {
  inputs: modalities,
  outputs: modalities,
  context: (v) => `${tokens(v.tokens)}${CONTEXT_KIND[v.kind]}${v.maxInput ? `; up to ${tokens(v.maxInput)} input` : ""}`,
  output: (v) => v.extended ? `${tokens(v.tokens)} by default; up to ${tokens(v.extended)} in an extended-output mode` : tokens(v.tokens),
  reasoning: (v) => [v.levels?.length ? `Effort levels: ${v.levels.join(", ")}` : "Effort levels not stated", v.default ? `default ${v.default}` : null, v.mode].filter(Boolean).join("; "),
  access: (v) => v,
  availability: (v) => [STATUS[v.status], v.releasedOn ? `released ${formatDay(v.releasedOn)}` : null, v.retiresOn ? `retires ${formatDay(v.retiresOn)}` : null].filter(Boolean).join(" · "),
};

const allowedUrl = (provider: Provider, url: string | null | undefined): string | null => {
  if (!url) return null;
  try { return new URL(url).protocol === "https:" && ADAPTERS[provider].allowed(url) ? url : null; } catch { return null; }
};

function fieldView<T>(provider: Provider, state: FieldState<T> | undefined, format: (v: T) => string): FieldView {
  const display = fieldDisplay(state);
  const pending: FieldView = { state: "pending", text: PENDING_TEXT, verifiedAt: null, dated: null, sourceUrl: null, note: null };
  if (display === "pending" || !state?.value || !state.verifiedAt) return pending;
  let text: string;
  try { text = format(state.value); } catch { return pending; }
  return { state: display, text, verifiedAt: state.verifiedAt, dated: `verified ${formatDay(state.verifiedAt)}`, sourceUrl: allowedUrl(provider, state.sourceUrl), note: display === "kept" ? KEPT_NOTE : null };
}

function priceView(provider: Provider, state: FieldState<FieldValues["pricing"]> | undefined, asOf: string): PriceView {
  const base = fieldView(provider, state, (p) => {
    const r = ratesOn(p, asOf), floor = p.startingAt ? "From " : "";
    return `${floor}${usd(r.input)} input / ${floor}${usd(r.output)} output per 1M tokens`;
  });
  const p = base.state === "pending" ? null : state!.value!;
  if (!p) return { ...base, input: null, output: null, conditions: null, cardNote: null };
  const r = ratesOn(p, asOf), floor = p.startingAt ? "From " : "";
  const schedule = p.changes.length ? `Published schedule: ${usd(p.input)} input / ${usd(p.output)} output, then ${p.changes.map((c) => `${usd(c.input)} input / ${usd(c.output)} output from ${formatDay(c.effectiveAt)}`).join(", then ")}.` : null;
  const conditions = [p.longContext ? `${capitalize(longContextText(p.longContext))}.` : null, schedule, p.note].filter(Boolean).join(" ");
  const cardNote = p.longContext ? `Different rates apply above ${compactTokens(p.longContext.above)} tokens; open the profile for conditions.`
    : p.changes.length ? "A dated price change is published; open the profile for the schedule."
      : p.startingAt ? "The lowest published tier; open the profile for the others."
        : "Other service tiers and tools can change the total.";
  return { ...base, input: `${floor}${usd(r.input)}`, output: `${floor}${usd(r.output)}`, conditions, cardNote };
}

// ---- Derived sentences --------------------------------------------------------

/**
 * Strengths and tradeoffs, built only from verified or kept values: a pending
 * field contributes nothing, and no sentence names a model, family or provider.
 */
export function describe(values: Partial<FieldValues>): { strengths: string[]; tradeoffs: string[] } {
  const strengths: string[] = [], tradeoffs: string[] = [];
  const { inputs, context, output, reasoning, pricing } = values;
  if (inputs) {
    const media = (["audio", "video"] as const).filter((m) => inputs.includes(m));
    if (media.length) strengths.push(`Accepts ${joinAnd(media)} input directly.`);
    if (inputs.includes("pdf")) strengths.push("Reads PDF input directly.");
    const missing = (["audio", "video"] as const).filter((m) => !inputs.includes(m));
    if (missing.length) tradeoffs.push(`${capitalize(joinAnd(missing))} input is not listed; such material needs converting first.`);
  }
  if (reasoning?.levels && reasoning.levels.length > 1) strengths.push(`Reasoning effort is adjustable (${reasoning.levels.join(", ")}).`);
  if (output?.extended) {
    strengths.push(`Output can reach ${tokens(output.extended)} in an extended-output mode.`);
    tradeoffs.push(`The default output limit is ${tokens(output.tokens)}.`);
  }
  if (context?.kind === "shared") tradeoffs.push("Input and output share one token budget.");
  if (pricing?.longContext) tradeoffs.push(`Requests above ${compactTokens(pricing.longContext.above)} tokens are billed at different rates.`);
  if (pricing?.startingAt) tradeoffs.push("The listed price is the lowest published tier, not a single rate.");
  return { strengths, tradeoffs };
}

// ---- Models and lineups ------------------------------------------------------

function sourceLabel(url: string, modelUrl: string | null): string {
  if (url === modelUrl) return "Official model page";
  const path = new URL(url).pathname.replace(/\.md$/, "").split("/").filter(Boolean);
  return `Official docs: ${(path.at(-1) ?? new URL(url).hostname).replace(/[-_]+/g, " ")}`;
}

function modelView(provider: Provider, base: { id: string; name: string; tagline: string | null; url: string | null; flagship: boolean }, fields: ProfileFields, asOf: string): ModelView {
  const views = {} as Record<FieldName, FieldView>, values: Partial<FieldValues> = {};
  for (const name of FIELD_NAMES) {
    const state = fields[name] as FieldState<never> | undefined;
    views[name] = name === "pricing" ? priceView(provider, fields.pricing, asOf) : fieldView(provider, state, (FORMAT as Record<string, (v: never) => string>)[name]);
    if (views[name].state !== "pending") (values as Record<FieldName, unknown>)[name] = state!.value;
  }
  const url = allowedUrl(provider, base.url);
  const urls = [url, ...FIELD_NAMES.flatMap((name) => [fields[name]?.sourceUrl, ...(fields[name]?.alsoFrom ?? [])])]
    .map((u) => allowedUrl(provider, u)).filter((u): u is string => !!u);
  const counts: Record<FieldDisplay, number> = { verified: 0, kept: 0, pending: 0 };
  for (const name of FIELD_NAMES) counts[views[name].state]++;
  const checked = FIELD_NAMES.map((name) => views[name].verifiedAt).filter((v): v is string => !!v).sort().at(-1) ?? null;
  return {
    ...base, provider, url, fields: views, price: views.pricing as PriceView, values, ...describe(values),
    sources: [...new Set(urls)].map((u) => ({ label: sourceLabel(u, url), url: u })), checkedAt: checked, counts,
  };
}

/** A stored entry is shown only when it still passes the publish rule and the provider's allowlist. */
function publishedEntry(provider: Provider, entry: LineupEntry): boolean {
  const allowed = ADAPTERS[provider].allowed;
  return MODEL_ID.test(entry.model.id) && !!entry.model.name.trim() && publishable(entry.model.evidence, allowed) && !!allowedUrl(provider, entry.model.url);
}

const entryView = (provider: Provider, entry: LineupEntry, asOf: string) =>
  modelView(provider, { id: entry.model.id, name: entry.model.name, tagline: entry.model.tagline?.trim() || null, url: entry.model.url, flagship: entry.flagship }, entry.profile?.fields ?? {}, asOf);

/**
 * Every provider's flagship and the rest of its lineup, in the provider's own
 * order. null when the lineups could not be read. `asOf` is today (YYYY-MM-DD)
 * for the published price schedule.
 */
export function lineupView(lineups: readonly ProviderLineup[] | null, asOf: string): ProviderView[] | null {
  if (!lineups) return null;
  return PROVIDERS.map((provider): ProviderView => {
    const lineup = lineups.find((l) => l.provider === provider);
    const entries = (lineup?.entries ?? []).filter((e) => publishedEntry(provider, e))
      .sort((a, b) => a.model.position - b.model.position);
    const flagship = entries.find((e) => e.flagship);
    const out = { provider, discoveredAt: lineup?.discoveredAt ?? null, discoveryFailed: !!lineup?.error };
    if (!flagship) return { ...out, status: "unavailable", flagship: null, others: [] };
    return { ...out, status: "listed", flagship: entryView(provider, flagship, asOf), others: entries.filter((e) => e !== flagship).map((e) => entryView(provider, e, asOf)) };
  });
}

export interface ListRow {
  id: string; name: string; tagline: string | null;
  /** parts: the input and output rates as stated ("$2", "From $0.10"); null when pending. */
  price: { field: FieldView; parts: [input: string, output: string] | null; title: string };
  /** text: the window in short form ("1M tokens"), or exactly PENDING_TEXT. */
  context: { field: FieldView; text: string; title: string };
  /** What the model accepts and what it produces, as the full field states them. */
  inputs: { field: FieldView; title: string };
  outputs: { field: FieldView; title: string };
}
/** The full text of a field with its date, for a tooltip; exactly PENDING_TEXT when pending. */
const fieldTitle = (f: FieldView) => (f.state === "pending" ? PENDING_TEXT : [f.text, f.dated, f.note].filter(Boolean).join(" · "));
/** One compact row of the home page list: short forms of the price and the context window. */
export function listRow(m: ModelView): ListRow {
  const price = m.price, context = m.fields.context;
  return {
    id: m.id, name: m.name, tagline: m.tagline,
    price: { field: price, parts: price.state !== "pending" && price.input && price.output ? [price.input, price.output] : null, title: fieldTitle(price) },
    context: { field: context, text: context.state !== "pending" && m.values.context ? `${compactTokens(m.values.context.tokens)} tokens` : PENDING_TEXT, title: fieldTitle(context) },
    inputs: { field: m.fields.inputs, title: fieldTitle(m.fields.inputs) },
    outputs: { field: m.fields.outputs, title: fieldTitle(m.fields.outputs) },
  };
}

/** Every model shown in the lineups, flagships first in provider order, then the rest. */
export function lineupModels(view: readonly ProviderView[] | null): ModelView[] {
  return (view ?? []).flatMap((p) => (p.flagship ? [p.flagship, ...p.others] : []));
}

/** One model's page, also for a model its provider no longer lists. */
export function profileView(data: ModelPageData, asOf: string): ProfileView {
  const model: DiscoveredModel | null = data.model;
  const view = modelView(data.provider, { id: data.modelId, name: data.name, tagline: model?.tagline?.trim() || null, url: model?.url ?? null, flagship: data.flagship && !data.archived }, data.profile.fields, asOf);
  return { ...view, archived: data.archived, firstListedAt: data.firstListedAt };
}

// ---- Comparison and guidance ---------------------------------------------------

/** The heading a comparison row sits under. */
export type ComparisonGroup = "Capability" | "Cost" | "Access";
export interface ComparisonRow {
  label: string; cells: FieldView[]; group: ComparisonGroup;
  /** Set on the two rows that stand for the standard price when it is shown as separate figures. */
  rate?: "input" | "output";
}
const STANDARD_PRICE = "Standard price";
const ROWS: [string, ComparisonGroup, (m: ModelView) => FieldView][] = [
  ["Inputs", "Capability", (m) => m.fields.inputs],
  ["Native output", "Capability", (m) => m.fields.outputs],
  ["Context budget", "Capability", (m) => m.fields.context],
  ["Maximum output", "Capability", (m) => m.fields.output],
  ["Reasoning controls", "Capability", (m) => m.fields.reasoning],
  [STANDARD_PRICE, "Cost", (m) => m.price],
  ["Pricing conditions", "Cost", (m) => (m.price.conditions ? { ...m.price, text: m.price.conditions } : m.price)],
  ["API access", "Access", (m) => m.fields.access],
  ["Availability", "Access", (m) => m.fields.availability],
];
export function comparisonRows(models: readonly ModelView[]): ComparisonRow[] {
  return ROWS.map(([label, group, cell]) => ({ label, group, cells: models.map(cell) }));
}
/** True when the price states both rates, so they can be shown as two aligned figures. */
export const hasBothRates = (price: PriceView): price is PriceView & { input: string; output: string } => price.state !== "pending" && !!price.input && !!price.output;
/**
 * The same rows with the standard price as two figures, input and output, so
 * the rates line up across models. Only when every compared model states both;
 * otherwise the single row stays exactly as it is. Each figure is the rate as
 * stated ("$2", "From $0.10") and keeps the price field's own state and date.
 */
export function splitPriceRows(rows: readonly ComparisonRow[], models: readonly ModelView[]): ComparisonRow[] {
  if (!models.length || !models.every((m) => hasBothRates(m.price))) return [...rows];
  return rows.flatMap((row): ComparisonRow[] => row.label !== STANDARD_PRICE ? [row] : [
    { label: "Input price", group: row.group, rate: "input", cells: models.map((m) => ({ ...m.price, text: m.price.input! })) },
    { label: "Output price", group: row.group, rate: "output", cells: models.map((m) => ({ ...m.price, text: m.price.output! })) },
  ]);
}
/**
 * The two rate rows, when both are among `rows`, for a layout that shows them
 * as one block. null when either is absent (not split, or filtered out), so a
 * filtered view never brings back a row the filter removed.
 */
export function ratePair(rows: readonly ComparisonRow[]): { input: ComparisonRow; output: ComparisonRow } | null {
  const input = rows.find((row) => row.rate === "input"), output = rows.find((row) => row.rate === "output");
  return input && output ? { input, output } : null;
}
export function differingRows(rows: readonly ComparisonRow[]): ComparisonRow[] {
  return rows.filter((row) => new Set(row.cells.map((c) => `${c.state}:${c.text}`)).size > 1);
}

export interface TaskGuidance { label: string; title: string; body: string; ids: string[] }
/** Task prompts for the flagships. A claim about a model is made only from values verified on the latest check. */
export function taskGuidance(models: readonly ModelView[], asOf: string): TaskGuidance[] {
  const ids = models.map((m) => m.id);
  const verified = (m: ModelView, name: FieldName) => m.fields[name].state === "verified";
  const media = models.filter((m) => verified(m, "inputs") && m.values.inputs!.includes("audio") && m.values.inputs!.includes("video"));
  const priced = models.filter((m) => verified(m, "pricing") && !m.values.pricing!.startingAt);
  const rate = (m: ModelView) => ratesOn(m.values.pricing!, asOf);
  const cheapest = priced.length === models.length && priced.length > 1 ? priced.find((m) => priced.every((o) => rate(m).input <= rate(o).input && rate(m).output <= rate(o).output)
    && priced.some((o) => rate(m).input < rate(o).input || rate(m).output < rate(o).output)) : undefined;
  return [
    { label: "Code & agents", title: "Test the same task with the same tools.", body: "Use your repository, expected changes and test suite to compare results. Documented reasoning controls help you configure the trial; they do not establish a coding-quality winner.", ids },
    { label: "Audio & video", title: media.length ? `Direct audio and video input: ${media.map((m) => m.name).join(", ")}.` : "Check the documented input formats.", body: media.length ? "These models list both audio and video as direct input. Direct input can reduce preprocessing; answer quality still needs a representative test." : "No model shown here has both audio and video input confirmed on the latest check. Check the source links before choosing a workflow.", ids },
    { label: "Research & documents", title: "Check evidence, recall and citations.", body: "Compare supported document formats and input budgets. Shared context includes output, and a bigger number alone does not demonstrate better recall or more accurate citations.", ids },
    { label: "Cost & speed", title: cheapest ? `${cheapest.name} has the lowest standard rates among these models.` : "Compare the total cost of your task.", body: "Rates shown are standard API prices as each provider states them. Long context, thinking, tools, retries and service tiers can change the bill. No comparable latency measurements are available here.", ids },
  ];
}

/** One line per model for the source note: when it was checked and how many fields are not current. */
export function freshnessNote(model: ModelView): string {
  const { kept, pending } = model.counts;
  if (!kept && !pending) return "Every field verified on the latest check of the official documents.";
  return [pending ? `${pending} ${pending === 1 ? "field" : "fields"} pending verification` : null, kept ? `${kept} shown as last verified` : null].filter(Boolean).join("; ") + ".";
}
