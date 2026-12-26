// Every model the tracker knows, by release date. Pure: the reading is in
// model-timeline-read.ts, so the rules here are tested with plain values.
//
// A date is never made up. A model without one is counted and listed apart, and
// a model that was only announced is not counted as released.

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
}

export interface Timeline {
  /** Newest first. */
  models: TimelineModel[];
  /** Tracked, but no release date was published. */
  undated: Omit<TimelineModel, "on">[];
}

export function timeline(listings: readonly ListedModel[], today: string): Timeline {
  const rows = listings.flatMap((model) => (isProvider(model.provider) ? [{ id: model.id, name: model.displayName || model.id, provider: model.provider, on: model.releasedOn, status: model.status, announced: model.status === "Announced" }] : []));
  const repeated = new Set(rows.filter((a, i) => rows.some((b, j) => i !== j && a.name === b.name)).map((row) => row.name));
  const named = rows.map((row) => (repeated.has(row.name) ? { ...row, name: `${row.name} (${row.id})` } : row));
  return {
    models: named.filter((row): row is TimelineModel => !!row.on && row.on <= today)
      .sort((a, b) => dayOf(b.on, today).localeCompare(dayOf(a.on, today)) || PROVIDERS.indexOf(a.provider) - PROVIDERS.indexOf(b.provider) || a.name.localeCompare(b.name, "en", { numeric: true })),
    undated: named.filter((row) => !row.on).map(({ id, name, provider, status, announced }) => ({ id, name, provider, status, announced })),
  };
}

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
export function landmarks(models: readonly TimelineModel[]): { id: string; name: string; on: string }[] {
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

export interface TimelineYear { year: number; /** Released, without models that were only announced. */ count: number; days: { on: string; models: TimelineModel[] }[] }

/** From this year back to the oldest on record, with the empty years between: leaving one out would bend the time line. */
export function byYear(models: readonly TimelineModel[], thisYear: number): TimelineYear[] {
  const oldest = Math.min(thisYear, ...models.map((model) => Number(model.on.slice(0, 4))));
  return Array.from({ length: thisYear - oldest + 1 }, (_, i) => {
    const year = thisYear - i, own = models.filter((model) => model.on.startsWith(`${year}-`)), days = new Map<string, TimelineModel[]>();
    for (const model of own) days.set(model.on, [...(days.get(model.on) ?? []), model]);
    return { year, count: own.filter((model) => !model.announced).length, days: [...days].map(([on, list]) => ({ on, models: list })) };
  });
}
