import { and, or, sql, eq } from "drizzle-orm";
import { tryGetDb } from "@/lib/db";
import { isStableVersionSql } from "@/lib/db/order";
import { events } from "@/lib/db/schema";
import { getProviderMeta } from "@/lib/provider-meta";
import { PROVIDERS } from "@/lib/providers";
import type { ProviderLineup } from "@/lib/lineup/read";
import { season, SEASON_DAYS, type Season } from "./season";

/** Null when the releases or the lineups could not be read: never a chart with missing stems. */
export async function readSeason(lineups: ProviderLineup[] | null, now = new Date()): Promise<Season | null> {
  const db = tryGetDb();
  if (!db || !lineups) return null;
  try {
    const at = sql<string>`coalesce(${events.publishedAt}, ${events.detectedAt})`;
    const rows = await db.select({ provider: events.provider, version: events.externalId, at })
      .from(events)
      .where(and(
        or(...PROVIDERS.map((provider) => and(eq(events.provider, provider), eq(events.source, getProviderMeta(provider).cliVersionSource)))),
        isStableVersionSql,
        sql`coalesce(${events.publishedAt}, ${events.detectedAt}) >= ${new Date(now.getTime() - SEASON_DAYS * 86_400_000).toISOString()}`,
      ));
    return season(PROVIDERS.map((provider) => ({
      provider, tool: getProviderMeta(provider).toolName,
      releases: rows.filter((row) => row.provider === provider).map((row) => ({ version: row.version, at: new Date(row.at).toISOString() })),
      launches: (lineups.find((lineup) => lineup.provider === provider)?.entries ?? []).flatMap(({ model, profile, flagship }) => {
        const on = profile?.fields.availability?.value?.releasedOn;
        return on ? [{ id: model.id, name: model.name, on, flagship }] : [];
      }),
    })), now);
  } catch {
    return null;
  }
}
