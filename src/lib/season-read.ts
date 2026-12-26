import { carriesName, indexReleases, plainName } from "@/lib/benchmarks/identity";
import type { BenchmarkRow } from "@/lib/benchmarks/feeds";
import { getBenchmarkData, type BenchmarkData } from "@/lib/benchmarks/read";
import { getProviderMeta } from "@/lib/provider-meta";
import { PROVIDERS, type Provider } from "@/lib/providers";
import type { ProviderLineup } from "@/lib/lineup/read";
import { formatDay } from "@/lib/lineup/view";
import { dayOf, type Timeline } from "./model-timeline";
import { getTimeline } from "./model-timeline-read";
import { season, type Measured, type Season, type SeasonLab, type SpanKey } from "./season";

const LAB: Record<Provider, RegExp> = { claude: /\bAnthropic\b/, openai: /\bOpenAI\b/, gemini: /\bGoogle\b/ };

/** Null when the models, the lineups with their release days or the scores could not be read: never a chart with missing stems. `note` says that the scores are old. */
export async function readSeason(span: SpanKey, lineups: ProviderLineup[] | null, now = new Date()): Promise<{ season: Season; note: string | null } | null> {
  if (!lineups) return null;
  const [known, results] = await Promise.all([getTimeline(), getBenchmarkData()]);
  if (!known) return null;
  const labs = measuredLabs(known, results.rows, now);
  return labs.every((lab) => lab.models.length) ? { season: season(span, labs, now), note: scoresNote(results) } : null;
}

export interface Scores { byId: ReadonlyMap<string, number>; note: string | null }
/** The score of each model that has a page here, by its ID. */
export async function readScores(known: Timeline, now = new Date()): Promise<Scores> {
  const results = await getBenchmarkData();
  return { byId: scoresById(measuredLabs(known, results.rows, now)), note: scoresNote(results) };
}

/** What a page has to say about the scores themselves: they could not be read, or their last check failed or is overdue. */
export function scoresNote({ rows, sources, unavailable }: BenchmarkData): string | null {
  const behind = sources.find(({ source, status }) => source === "benchmarks_epoch" && status !== "current");
  if (unavailable || (behind && !rows.some(isIndex))) return "The performance scores are temporarily unavailable.";
  return behind ? behind.verifiedAt ? `Scores last checked ${formatDay(behind.verifiedAt)}.` : "These scores may be out of date." : null;
}

export const scoresById = (labs: readonly SeasonLab[]): ReadonlyMap<string, number> =>
  new Map(labs.flatMap((lab) => lab.models).flatMap(({ id, score }) => (id ? [[id, Math.round(score)] as const] : [])));

const isIndex = (row: BenchmarkRow) => row.benchmark === "eci";

/**
 * Every result of the index as a model with a day and a name: our own, with its page, when the result is certainly about
 * that release, and else the publisher's. A result that may be about a model that is not out yet is left out.
 */
export function measuredLabs({ models, planned }: Timeline, rows: readonly BenchmarkRow[], now: Date): SeasonLab[] {
  const today = now.toISOString().slice(0, 10);
  return PROVIDERS.map((provider) => {
    const own = [...models, ...planned].filter((model) => model.provider === provider && !model.alias), ahead = own.filter((model) => model.announced || planned.includes(model));
    const results = rows.filter((row) => isIndex(row) && LAB[provider].test(row.organization)), releases = indexReleases(own, results);
    return {
      provider, label: getProviderMeta(provider).label,
      models: results.flatMap((row, i): Measured[] => {
        const sure = releases[i], on = sure ? dayOf(sure.on, today) : row.released;
        if (!on || on > today || (!sure && ahead.some((model) => carriesName(model, row.model)))) return [];
        return [{ key: row.label, id: sure?.id ?? null, name: sure ? plainName(sure) : row.model, on, score: row.score, low: row.low, high: row.high, announced: !!sure?.announced }];
      }),
    };
  });
}
