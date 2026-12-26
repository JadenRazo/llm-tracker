import { canonicalModelKey } from "@/lib/benchmarks/identity";
import type { BenchmarkRow } from "@/lib/benchmarks/feeds";
import { getBenchmarkData, type BenchmarkData } from "@/lib/benchmarks/read";
import { getProviderMeta } from "@/lib/provider-meta";
import { PROVIDERS, type Provider } from "@/lib/providers";
import type { ProviderLineup } from "@/lib/lineup/read";
import { formatDay } from "@/lib/lineup/view";
import { dayOf, type Timeline, type TimelineModel } from "./model-timeline";
import { getTimeline } from "./model-timeline-read";
import { season, type Measured, type Season, type SeasonLab, type SpanKey } from "./season";

const LAB: Record<Provider, RegExp> = { claude: /\bAnthropic\b/, openai: /\bOpenAI\b/, gemini: /\bGoogle\b/ };
/** "GPT-4 (Mar 2023)": the versions of one model are told apart by month. */
const DATED = / \((?:[A-Z][a-z]+\.? )?\d{4}\)$/;
/** "Nano Banana Pro (gemini-3-pro-image)": our list adds the ID where two models share a name. */
const WITH_ID = / \([a-z0-9][a-z0-9.-]+\)$/;
/** The index often has the day of the announcement and we the day in the API. The versions of one model lie further apart than this. */
const DAYS_APART = 3, DAY = 86_400_000;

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
const nameOf = (model: TimelineModel) => model.name.replace(WITH_ID, "");
const key = (name: string) => canonicalModelKey(name.replace(DATED, ""));

/** The models a result may be about, by its name without the month. A name that is the ID of one of them means no other. */
function namesakes(models: readonly TimelineModel[], label: string): TimelineModel[] {
  const own = models.filter((model) => canonicalModelKey(model.id) === key(label));
  return own.length ? own : models.filter((model) => key(nameOf(model)) === key(label));
}

/** Whether a result of that day is about this very release. The versions of a model share its name, so only the day can tell, or the day in the ID. */
const isRelease = ({ id, on }: TimelineModel, released: string | null) => released !== null
  && (id.endsWith(`-${released.replaceAll("-", "")}`) || (on.length === 7 ? released.startsWith(on) : Math.abs(Date.parse(released) - Date.parse(on)) <= DAYS_APART * DAY));

/**
 * Every result of the index as a model with a day and a name: our own, with its page, when the result is certainly about
 * that release, and else the publisher's. A model that is planned or only announced is known by its name on any day.
 */
export function measuredLabs({ models, planned }: Timeline, rows: readonly BenchmarkRow[], now: Date): SeasonLab[] {
  const today = now.toISOString().slice(0, 10);
  return PROVIDERS.map((provider) => {
    const own = models.filter((model) => model.provider === provider && !model.alias), ahead = [...planned.filter((model) => model.provider === provider), ...own.filter((model) => model.announced)];
    const results = rows.filter((row) => isIndex(row) && LAB[provider].test(row.organization)).map((row) => {
      const fitting = namesakes(own, row.model).filter((model) => isRelease(model, row.released));
      return { row, model: fitting.length === 1 ? fitting[0] : null };
    });
    // Two results for one release: one of them is about another version, and nothing says which.
    const claims = results.map((result) => result.model);
    return {
      provider, label: getProviderMeta(provider).label,
      models: results.flatMap(({ row, model }): Measured[] => {
        const sure = model && claims.indexOf(model) === claims.lastIndexOf(model) ? model : null, on = sure ? dayOf(sure.on, today) : row.released;
        if (!on || on > today || (!sure && namesakes(ahead, row.model).length)) return [];
        return [{ key: row.label, id: sure?.id ?? null, name: sure ? nameOf(sure) : row.model, on, score: row.score, low: row.low, high: row.high, announced: !!sure?.announced }];
      }),
    };
  });
}
