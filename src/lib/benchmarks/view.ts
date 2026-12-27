// Everything the comparison and model pages need, resolved once per request.

import { cache } from "react";
import { getLineup } from "@/lib/lineup/read";
import { lineupModels, lineupView, type ProviderView } from "@/lib/lineup/view";
import { LABS, readModelDirectory, type DirectoryEntry } from "@/lib/model-directory";
import { absentModels, historyFor, lifecycle } from "@/lib/model-history";
import { releasable } from "@/lib/model-timeline";
import { knownTimeline } from "@/lib/model-timeline-read";
import { comparison, coverage, resultsByModel, type ComparedModel } from "./compare";
import type { BenchmarkRow } from "./feeds";
import { getBenchmarkData } from "./read";
import { DEFAULT_BENCHMARKS } from "./registry";
import { MAX_COMPARED, distinctNames, requestedIds, type PickerOption } from "./selection";

const getDirectory = cache(() => readModelDirectory());

/**
 * Every model the tracker knows: the catalog, plus any model of a provider's
 * current lineup that the catalog does not hold yet, plus recorded models from
 * before the catalog. `lineup` is null when the lineups could not be read; then
 * there are no flagships, never bundled ones.
 */
export const getTrackedModels = cache(async () => {
  const [directory, lineups, benchmarks] = await Promise.all([getDirectory(), getLineup(), getBenchmarkData()]);
  const asOf = new Date().toISOString().slice(0, 10);
  return { ...trackedModels(directory, lineupView(lineups, asOf), benchmarks.rows, asOf), benchmarks };
});

const otherIds = ({ id, provider }: DirectoryEntry) => { const entry = historyFor(id, provider); return entry ? [entry.id, ...entry.aliases].filter((other) => other !== id) : []; };

/** The pure part of getTrackedModels: every lineup model, not only flagships, can be chosen. */
export function trackedModels(directory: readonly DirectoryEntry[] | null, lineup: ProviderView[] | null, rows: readonly BenchmarkRow[], asOf = new Date().toISOString().slice(0, 10)) {
  const listed = lineupModels(lineup);
  const tracked = new Map<string, DirectoryEntry>();
  for (const entry of directory ?? []) tracked.set(entry.id, entry);
  for (const model of listed) if (!tracked.has(model.id)) tracked.set(model.id, { id: model.id, name: model.name, provider: model.provider, firstSeenAt: "" });
  // Only next to a catalog that was read: without it, nothing says which recorded models it already covers.
  if (directory) for (const entry of absentModels([...tracked.values()])) tracked.set(entry.id, { id: entry.id, name: entry.name, provider: entry.provider, firstSeenAt: "" });
  const models = [...tracked.values()];
  const ended = (model: DirectoryEntry) => { const entry = historyFor(model.id, model.provider); return !!entry && !lifecycle(entry, asOf).available; };
  const byModel = resultsByModel(rows, models.map((m) => ({ id: m.id, name: m.name, aliases: otherIds(m) })), releasable(knownTimeline(directory ?? [], lineup, asOf)));
  const flagships = listed.filter((m) => m.flagship);
  const picks = new Set(flagships.map((m) => m.id));
  const options: PickerOption[] = distinctNames(models).map((m) => ({ id: m.id, name: m.name, provider: m.provider, lab: LABS[m.provider], aliases: otherIds(m), ...coverage(m.id, byModel), pick: picks.has(m.id), ended: !picks.has(m.id) && ended(m) }));
  return { models, byModel, options, lineup, listed, flagships, directoryUnavailable: directory === null };
}

export async function loadComparison(raw: string | undefined) {
  return selectTracked(await getTrackedModels(), raw);
}

/** The tracked model an ID stands for: its own, or else the one listed under another ID its provider gave it. */
function trackedFor(models: readonly DirectoryEntry[], id: string): DirectoryEntry | undefined {
  const own = models.find((m) => m.id === id), entry = own ? null : historyFor(id);
  return own ?? (entry ? [entry.id, ...entry.aliases] : []).map((other) => models.find((m) => m.id === other && m.provider === entry!.provider)).find(Boolean);
}

/** The models a ?models= parameter selects from the tracked set; the rest are unresolved. */
export function selectTracked<T extends Pick<ReturnType<typeof trackedModels>, "models" | "flagships" | "byModel">>(tracked: T, raw: string | undefined) {
  // No parameter: the flagship of each lab. An empty parameter: nothing selected.
  // Two IDs of one model select it once, so the limit counts models, not IDs.
  const asked = raw === undefined ? tracked.flagships.map((m) => m.id) : requestedIds(raw, 4 * MAX_COMPARED);
  const found = asked.map((id) => trackedFor(tracked.models, id));
  const selected: ComparedModel[] = distinctNames(found.flatMap((model, i) => (model && found.indexOf(model) === i ? [{ id: model.id, name: model.name, provider: model.provider }] : [])).slice(0, MAX_COMPARED));
  const unresolved = asked.filter((_, i) => !found[i]).slice(0, MAX_COMPARED);
  return { ...tracked, selected, unresolved, table: comparison(selected, tracked.byModel), defaultCount: DEFAULT_BENCHMARKS.length };
}
