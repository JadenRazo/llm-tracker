// Everything the comparison and model pages need, resolved once per request.

import { cache } from "react";
import { getLineup } from "@/lib/lineup/read";
import { lineupModels, lineupView, type ProviderView } from "@/lib/lineup/view";
import { LABS, readModelDirectory, type DirectoryEntry } from "@/lib/model-directory";
import { comparison, coverage, resultsByModel, type ComparedModel } from "./compare";
import type { BenchmarkRow } from "./feeds";
import { getBenchmarkData } from "./read";
import { DEFAULT_BENCHMARKS } from "./registry";
import { requestedIds } from "./selection";
import type { PickerOption } from "@/components/benchmarks/model-picker";

const getDirectory = cache(() => readModelDirectory());

/**
 * Every model the tracker knows: the catalog, plus any model of a provider's
 * current lineup that the catalog does not hold yet. `lineup` is null when the
 * lineups could not be read; then there are no flagships, never bundled ones.
 */
export const getTrackedModels = cache(async () => {
  const [directory, lineups, benchmarks] = await Promise.all([getDirectory(), getLineup(), getBenchmarkData()]);
  return { ...trackedModels(directory, lineupView(lineups, new Date().toISOString().slice(0, 10)), benchmarks.rows), benchmarks };
});

/** The pure part of getTrackedModels: every lineup model, not only flagships, can be chosen. */
export function trackedModels(directory: readonly DirectoryEntry[] | null, lineup: ProviderView[] | null, rows: readonly BenchmarkRow[]) {
  const listed = lineupModels(lineup);
  const tracked = new Map<string, DirectoryEntry>();
  for (const entry of directory ?? []) tracked.set(entry.id, entry);
  for (const model of listed) if (!tracked.has(model.id)) tracked.set(model.id, { id: model.id, name: model.name, provider: model.provider, firstSeenAt: "" });
  const models = [...tracked.values()];
  const byModel = resultsByModel(rows, models);
  const flagships = listed.filter((m) => m.flagship);
  const picks = new Set(flagships.map((m) => m.id));
  const options: PickerOption[] = models.map((m) => ({ id: m.id, name: m.name, provider: m.provider, lab: LABS[m.provider], coverage: coverage(m.id, byModel), pick: picks.has(m.id) }));
  return { models, byModel, options, lineup, listed, flagships, directoryUnavailable: directory === null };
}

export async function loadComparison(raw: string | undefined) {
  return selectTracked(await getTrackedModels(), raw);
}

/** The models a ?models= parameter selects from the tracked set; the rest are unresolved. */
export function selectTracked<T extends Pick<ReturnType<typeof trackedModels>, "models" | "flagships" | "byModel">>(tracked: T, raw: string | undefined) {
  // No parameter: the flagship of each lab. An empty parameter: nothing selected.
  const asked = raw === undefined ? tracked.flagships.map((m) => m.id) : requestedIds(raw);
  const selected: ComparedModel[] = asked.flatMap((id) => { const model = tracked.models.find((m) => m.id === id); return model ? [{ id: model.id, name: model.name, provider: model.provider }] : []; });
  const unresolved = asked.filter((id) => !selected.some((m) => m.id === id));
  return { ...tracked, selected, unresolved, table: comparison(selected, tracked.byModel), defaultCount: DEFAULT_BENCHMARKS.length };
}
