// Which models a comparison shows. The selection lives in the URL so it can be
// bookmarked and shared, and the server renders exactly what the URL names.

import type { Provider } from "@/lib/providers";

export const MAX_COMPARED = 4;
const MODEL_ID = /^[a-z0-9][a-z0-9._-]{1,99}$/;

/** A tracked model as the picker on the compare page offers it. */
export interface PickerOption {
  id: string;
  name: string;
  provider: Provider;
  lab: string;
  /** Other IDs its provider gave it, found by the search as well. */
  aliases: readonly string[];
  /** How many of the default benchmarks have an independent result for it. */
  coverage: number;
  /** How many further benchmarks have anything to show for it. */
  other: number;
  /** The first model of its lab's current lineup. */
  pick: boolean;
  /** Its provider does not serve it, or never did. */
  ended: boolean;
}

/** The options a search leaves. Models still served come first, then those with results: a comparison can say something about them. */
export function matchingOptions(options: readonly PickerOption[], query: string, selected: readonly string[]): PickerOption[] {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return options.filter((o) => !selected.includes(o.id) && terms.every((term) => [o.name, o.id, o.lab, ...o.aliases].join(" ").toLowerCase().includes(term)))
    .sort((a, b) => Number(b.pick) - Number(a.pick) || Number(a.ended) - Number(b.ended) || b.coverage - a.coverage || b.other - a.other);
}

/** What the picker says about a model: whether it can still be used, and how much there is to compare. `defaultCount` is null while no results could be read: that says nothing about the model. */
export function optionNote({ coverage, other, ended }: Pick<PickerOption, "coverage" | "other" | "ended">, defaultCount: number | null): string {
  const scores = defaultCount === null ? "" : coverage ? `${coverage} of ${defaultCount} main benchmarks` : other ? `${other} other ${other === 1 ? "benchmark" : "benchmarks"}` : ended ? "No scores found" : "No scores found yet";
  return [ended && "Not available", scores].filter(Boolean).join(" · ");
}

export interface SelectableModel { id: string; name: string; provider: Provider; firstSeenAt?: string }

/** IDs asked for in `?models=`, in order, without duplicates or malformed entries. */
export function requestedIds(raw: string | null | undefined, most = MAX_COMPARED): string[] {
  return [...new Set((raw ?? "").split(",").filter((id) => MODEL_ID.test(id)))].slice(0, most);
}

/** Models that share a name with another one here get their ID behind it. */
export const distinctNames = <T extends { id: string; name: string }>(models: readonly T[]): T[] =>
  models.map((m) => (models.some((o) => o.id !== m.id && o.name === m.name) ? { ...m, name: `${m.name} (${m.id})` } : m));

/** Canonical link for a selection. An empty selection is the bare page. */
export function compareHref(ids: readonly string[]): string {
  const valid = requestedIds(ids.join(","));
  return valid.length ? `/compare?models=${valid.join(",")}` : "/compare?models=";
}
