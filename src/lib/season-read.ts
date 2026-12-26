import { and, or, sql, eq } from "drizzle-orm";
import { tryGetDb } from "@/lib/db";
import { isStableVersionSql } from "@/lib/db/order";
import { events } from "@/lib/db/schema";
import { getProviderMeta } from "@/lib/provider-meta";
import { PROVIDERS } from "@/lib/providers";
import type { ProviderLineup } from "@/lib/lineup/read";
import { counts, dayOf, landmarks, type Timeline } from "./model-timeline";
import { getTimeline } from "./model-timeline-read";
import { season, SEASON_DAYS, type Season, type SeasonLab, type SpanKey } from "./season";

/** Null when the releases, the models or the lineups could not be read: never a chart with missing stems. */
export async function readSeason(span: SpanKey, lineups: ProviderLineup[] | null, now = new Date()): Promise<Season | null> {
  if (!lineups) return null;
  if (span === "days") return readToolReleases(lineups, now);
  const known = await getTimeline();
  return known && season(span, modelLabs(known, lineups, now), now);
}

/** Every released model as one step. Rings: the first model of each new number, and today's flagships. */
export function modelLabs({ models }: Timeline, lineups: ProviderLineup[], now: Date): SeasonLab[] {
  const today = now.toISOString().slice(0, 10), flagships = new Set(lineups.flatMap((lineup) => lineup.entries.filter((entry) => entry.flagship).map((entry) => entry.model.id)));
  return PROVIDERS.map((provider) => {
    const own = models.filter((model) => model.provider === provider && counts(model)), named = landmarks(own);
    return {
      provider, label: getProviderMeta(provider).label,
      steps: own.map((model) => ({ id: model.id, name: model.name, at: `${dayOf(model.on, today)}T12:00:00.000Z`, ...(model.on.length === 7 && { month: true as const }) })),
      rings: [
        ...own.filter((model) => flagships.has(model.id)).map((model) => ({ id: model.id, name: model.name, on: dayOf(model.on, today), flagship: true })),
        ...named.filter((model) => !flagships.has(model.id)).map((model) => ({ ...model, on: dayOf(model.on, today), flagship: false })),
      ],
    };
  });
}

async function readToolReleases(lineups: ProviderLineup[], now: Date): Promise<Season | null> {
  const db = tryGetDb();
  if (!db) return null;
  try {
    const at = sql<string>`coalesce(${events.publishedAt}, ${events.detectedAt})`;
    const rows = await db.select({ provider: events.provider, version: events.externalId, at })
      .from(events)
      .where(and(
        or(...PROVIDERS.map((provider) => and(eq(events.provider, provider), eq(events.source, getProviderMeta(provider).cliVersionSource)))),
        isStableVersionSql,
        sql`coalesce(${events.publishedAt}, ${events.detectedAt}) >= ${new Date(now.getTime() - SEASON_DAYS * 86_400_000).toISOString()}`,
      ));
    return { lineup: lineups.reduce((sum, one) => sum + one.entries.length, 0), ...season("days", PROVIDERS.map((provider) => ({
      provider, label: getProviderMeta(provider).toolName,
      steps: rows.filter((row) => row.provider === provider).map((row) => ({ name: row.version, at: new Date(row.at).toISOString() })),
      rings: (lineups.find((lineup) => lineup.provider === provider)?.entries ?? []).flatMap(({ model, profile, flagship }) => {
        const on = profile?.fields.availability?.value?.releasedOn;
        return on ? [{ id: model.id, name: model.name, on, flagship }] : [];
      }),
    })), now) };
  } catch {
    return null;
  }
}
