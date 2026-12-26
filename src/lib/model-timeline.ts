// Every model the tracker knows, by release date. Pure: the reading is in
// model-timeline-read.ts, so the rules here are tested with plain values.
//
// A date is never made up. A model without one is counted and listed apart. A
// model that was only announced is listed and not counted as released, and so
// is an ID that only points at another model.

import type { ListedModel } from "@/lib/model-catalog";
import { MODEL_HISTORY } from "@/lib/model-history";
import { PROVIDERS, isProvider, type Provider } from "@/lib/providers";

export interface TimelineModel {
  id: string;
  name: string;
  provider: Provider;
  /** YYYY-MM-DD, or YYYY-MM when the lab published only the month. */
  on: string;
  /** "Announced", "Retired Jan 5, 2026"; null when there is nothing to add. */
  status: string | null;
  announced: boolean;
  /** Only another way to reach a model that is listed itself. */
  alias: boolean;
}

/** One rule for every total, bar and ring: what is not a released model of its own is not counted. */
export const counts = ({ announced, alias }: Pick<TimelineModel, "announced" | "alias">): boolean => !announced && !alias;

/**
 * What the list leaves out on purpose, in the words the page shows. The same
 * groups, with the details, are in docs/model-history.md; a test compares them.
 */
export const LEFT_OUT: readonly string[] = [
  "dated copies, most previews and special set-ups of a model already listed",
  "IDs whose lab gives no release date, such as claude-1.3 and gpt-5-search-api",
  "the smaller sizes of GPT-3, Gemma and OpenAI’s first embedding models, and the special versions of Gemma",
  "Google’s other models from before Gemini or outside its API, such as PaLM and Imagen 2",
  "most experimental Gemini versions",
  "agents, such as Google’s Deep Research",
  "models made for a lab’s own apps, such as GPT-5.3-Codex-Spark",
  "research projects other than GPT-1 and GPT-2, such as the first DALL·E of 2021",
  "models given only to selected partners without a public page",
];

export interface Timeline {
  /** Newest first. */
  models: TimelineModel[];
  /** The published day has not come yet. No page shows these; they are known, so that none is taken for a released one. */
  planned: TimelineModel[];
  /** Tracked, but no release date was published. */
  undated: Omit<TimelineModel, "on">[];
}

export function timeline(listings: readonly ListedModel[], today: string): Timeline {
  const rows = listings.flatMap((model) => (isProvider(model.provider) ? [{ id: model.id, name: model.displayName || model.id, provider: model.provider, on: model.releasedOn, status: model.status, announced: model.status === "Announced", alias: !!model.aliasOf }] : []));
  const repeated = new Set(rows.filter((a, i) => rows.some((b, j) => i !== j && a.name === b.name)).map((row) => row.name));
  const named = rows.map((row) => (repeated.has(row.name) ? { ...row, name: `${row.name} (${row.id})` } : row));
  const dated = named.filter((row): row is TimelineModel => !!row.on);
  return {
    planned: dated.filter((row) => row.on > today),
    models: dated.filter((row) => row.on <= today)
      .sort((a, b) => dayOf(b.on, today).localeCompare(dayOf(a.on, today)) || PROVIDERS.indexOf(a.provider) - PROVIDERS.indexOf(b.provider) || a.name.localeCompare(b.name, "en", { numeric: true })),
    undated: named.filter((row) => !row.on).map(({ id, name, provider, status, announced, alias }) => ({ id, name, provider, status, announced, alias })),
  };
}

/** Every model a result may be about: also those that are not out yet, and those without a day. */
export const releasable = ({ models, planned, undated }: Timeline): (Omit<TimelineModel, "on"> & { on?: string })[] => [...models, ...planned, ...undated].filter((model) => !model.alias);

/** The day a date stands at. A month without a day stands at its last one: only then is the model certain to be out. */
export function dayOf(on: string, today: string): string {
  if (on.length !== 7) return on;
  const [year, month] = on.split("-").map(Number), last = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
  return last < today ? last : today;
}

/**
 * The first model of every new number a lab reached, as in "GPT-4" or "Claude 3".
 * The family is the word most of the lab's names start with, and the name is cut
 * behind the number, so nothing here is written down or invented.
 */
export function landmarks(listed: readonly TimelineModel[]): { id: string; name: string; on: string }[] {
  const models = listed.filter(counts);
  const words = new Map<string, number>();
  for (const { name } of models) { const word = name.split(/[\s-]/)[0]; words.set(word, (words.get(word) ?? 0) + 1); }
  const family = [...words].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (!family) return [];
  const numbered = new RegExp(`^${family.replace(/[^\w]/g, "\\$&")}[\\s-](?:[A-Za-z]+\\s)?(\\d+)(?:\\.\\d+)?`);
  const seen = new Set<string>(), found: { id: string; name: string; on: string }[] = [];
  // On one day the plainest name stands for the number: "GPT-5" before "GPT-5 mini".
  for (const model of [...models].sort((a, b) => a.on.localeCompare(b.on) || a.name.length - b.name.length || a.name.localeCompare(b.name))) {
    const match = model.name.match(numbered);
    if (!match || seen.has(match[1])) continue;
    seen.add(match[1]);
    found.push({ id: model.id, name: match[0], on: model.on });
  }
  return found;
}

/** The year of the oldest model on record, for "Since 2018". */
export const FIRST_YEAR = Number(MODEL_HISTORY.flatMap((entry) => entry.released ?? []).reduce((a, b) => (a < b ? a : b)).slice(0, 4));

export interface TimelineYear { year: number; /** What counts() counts; `days` also holds the rest. */ count: number; days: { on: string; models: TimelineModel[] }[] }

/** From this year back to the oldest on record, with the empty years between: leaving one out would bend the time line. */
export function byYear(models: readonly TimelineModel[], thisYear: number): TimelineYear[] {
  const oldest = Math.min(thisYear, ...models.map((model) => Number(model.on.slice(0, 4))));
  return Array.from({ length: thisYear - oldest + 1 }, (_, i) => {
    const year = thisYear - i, own = models.filter((model) => model.on.startsWith(`${year}-`)), days = new Map<string, TimelineModel[]>();
    for (const model of own) days.set(model.on, [...(days.get(model.on) ?? []), model]);
    return { year, count: own.filter(counts).length, days: [...days].map(([on, list]) => ({ on, models: list })) };
  });
}
