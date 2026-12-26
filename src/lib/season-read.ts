import { canonicalModelKey, modelMatcher } from "@/lib/benchmarks/identity";
import type { BenchmarkRow } from "@/lib/benchmarks/feeds";
import { getBenchmarkData } from "@/lib/benchmarks/read";
import { getProviderMeta } from "@/lib/provider-meta";
import { PROVIDERS, type Provider } from "@/lib/providers";
import type { ProviderLineup } from "@/lib/lineup/read";
import { dayOf, type Timeline } from "./model-timeline";
import { getTimeline } from "./model-timeline-read";
import { season, type Measured, type Season, type SeasonLab, type SpanKey } from "./season";

const LAB: Record<Provider, RegExp> = { claude: /\bAnthropic\b/, openai: /\bOpenAI\b/, gemini: /\bGoogle\b/ };
/** "GPT-4 (Mar 2023)": the publisher tells the versions of one model apart by month. */
const DATED = / \((?:[A-Z][a-z]+\.? )?\d{4}\)$/;
/** "Nano Banana Pro (gemini-3-pro-image)": our list adds the ID where two models share a name. */
const WITH_ID = / \([a-z0-9][a-z0-9.-]+\)$/;

/** Null when the models, the lineups or the scores could not be read: never a chart with missing stems. */
export async function readSeason(span: SpanKey, lineups: ProviderLineup[] | null, now = new Date()): Promise<Season | null> {
  if (!lineups) return null;
  const [known, results] = await Promise.all([getTimeline(), getBenchmarkData()]);
  if (!known) return null;
  const labs = measuredLabs(known, results.rows, new Set(lineups.flatMap((lineup) => lineup.entries.map((entry) => entry.model.id))), now);
  return labs.every((lab) => lab.models.length) ? season(span, labs, now) : null;
}

/** The score of each model that has a page here, by its ID. Later versions of a model share the page of the first, whose score it is. */
export async function readScores(known: Timeline, now = new Date()): Promise<ReadonlyMap<string, number>> {
  return scoresById(measuredLabs(known, (await getBenchmarkData()).rows, new Set(), now));
}

export function scoresById(labs: readonly SeasonLab[]): ReadonlyMap<string, number> {
  const scores = new Map<string, number>();
  for (const { id, score } of labs.flatMap((lab) => lab.models)) if (id && !scores.has(id)) scores.set(id, Math.round(score));
  return scores;
}

/** Every result of the index as a model with a day, a name and, where we have one, a page. */
export function measuredLabs({ models }: Timeline, rows: readonly BenchmarkRow[], current: ReadonlySet<string>, now: Date): SeasonLab[] {
  const today = now.toISOString().slice(0, 10), own = models.filter((model) => !model.alias), byId = new Map(own.map((model) => [model.id, model]));
  const match = modelMatcher(own.map((model) => ({ id: model.id, name: model.name.replace(WITH_ID, "") })));
  const index = rows.filter((row) => row.benchmark === "eci").sort((a, b) => (a.released ?? "").localeCompare(b.released ?? "") || a.label.localeCompare(b.label));
  const taken = new Set(index.flatMap((row) => match(row.model) ?? []));
  const seen = new Set<string>();
  return PROVIDERS.map((provider) => ({
    provider, label: getProviderMeta(provider).label,
    models: index.filter((row) => LAB[provider].test(row.organization)).flatMap((row): Measured[] => {
      const exact = byId.get(match(row.model) ?? ""), plain = row.model.replace(DATED, ""), base = exact ?? byId.get(match(plain) ?? "");
      // Our own day comes first, so that the chart and the list agree. A later version of a model has only the publisher's.
      const on = exact ? dayOf(exact.on, today) : row.released;
      if (!on || on > today) return [];
      // The first version carries the plain name, and a later one says which it is.
      const key = canonicalModelKey(plain), first = !exact && plain !== row.model && !(base && taken.has(base.id)) && !seen.has(key);
      seen.add(key);
      return [{ key: row.label, id: base?.id ?? null, name: exact ? exact.name.replace(WITH_ID, "") : first ? plain : row.model, on, score: row.score, low: row.low, high: row.high, current: !!exact && current.has(exact.id), announced: !!exact?.announced }];
    }),
  }));
}
