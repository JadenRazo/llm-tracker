import { cache } from "react";
import { tryGetDb } from "@/lib/db";
import { models } from "@/lib/db/schema";
import { getLineup } from "@/lib/lineup/read";
import { lineupModels, lineupView, statedReleases, type ProviderView } from "@/lib/lineup/view";
import { catalogListing } from "@/lib/model-history";
import { PROVIDERS } from "@/lib/providers";
import { timeline, type Timeline } from "./model-timeline";

interface CatalogEntry { id: string; name: string | null; provider: string }

/**
 * Every model of the catalog, of the lineups (which list a new one up to two hours earlier) and of our records. The days
 * the lineups state win; when they could not be read, the recorded ones stand.
 */
export function knownTimeline(catalog: readonly CatalogEntry[], lineup: readonly ProviderView[] | null, today: string): Timeline {
  const listed = new Set(catalog.map(({ id }) => id)), entries = [...catalog, ...lineupModels(lineup).filter(({ id }) => !listed.has(id))], stated = statedReleases(lineup);
  return timeline(PROVIDERS.flatMap((provider) => catalogListing(provider, entries.filter((entry) => entry.provider === provider)
    .map(({ id, name }) => ({ id, provider, displayName: name, contextWindow: null, capabilities: null, firstSeenAt: null })), stated, today)), today);
}

/** Null when the catalog could not be read: recorded models alone would look like the whole list. */
export const getTimeline = cache(async (): Promise<Timeline | null> => {
  const db = tryGetDb();
  if (!db) return null;
  const today = new Date().toISOString().slice(0, 10);
  try {
    const [rows, lineup] = await Promise.all([db.select({ id: models.id, name: models.displayName, provider: models.provider }).from(models), getLineup()]);
    return knownTimeline(rows, lineupView(lineup, today), today);
  } catch {
    return null;
  }
});
