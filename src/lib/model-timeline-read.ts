import { cache } from "react";
import { tryGetDb } from "@/lib/db";
import { models } from "@/lib/db/schema";
import { getLineup } from "@/lib/lineup/read";
import { lineupModels, lineupView } from "@/lib/lineup/view";
import { catalogListing } from "@/lib/model-history";
import { PROVIDERS } from "@/lib/providers";
import { timeline, type Timeline } from "./model-timeline";

/** Null when the catalog could not be read: recorded models alone would look like the whole list. */
export const getTimeline = cache(async (): Promise<Timeline | null> => {
  const db = tryGetDb();
  if (!db) return null;
  const today = new Date().toISOString().slice(0, 10);
  try {
    const [rows, lineup] = await Promise.all([db.select().from(models), getLineup()]);
    // The dates of the current lineups win. When they could not be read, the recorded ones stand.
    const stated = new Map(lineupModels(lineupView(lineup, today)).flatMap((model) => (model.values.availability?.releasedOn ? [[model.id, model.values.availability.releasedOn] as const] : [])));
    return timeline(PROVIDERS.flatMap((provider) => catalogListing(provider, rows.filter((row) => row.provider === provider), stated, today)), today);
  } catch {
    return null;
  }
});
