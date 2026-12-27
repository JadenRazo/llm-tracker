// Reads the stored updates for the lists of them: home, a provider's pages and the feeds. Server only.

import { and, eq, inArray, ne, notInArray, sql, type SQL } from "drizzle-orm";
import { activityKey, type ActivityRow } from "@/lib/activity";
import type { Database } from "@/lib/db";
import { eventRecencyDesc } from "@/lib/db/order";
import { events } from "@/lib/db/schema";
import { getProviderMeta } from "@/lib/provider-meta";
import { PROVIDERS, type Provider } from "@/lib/providers";
import { withReleaseDates } from "@/lib/release-dates";

/** A row without its text. Texts are long, and only the rows that a list shows need theirs. */
const LIGHT = { id: events.id, provider: events.provider, externalId: events.externalId, source: events.source, type: events.type, title: events.title, url: events.url, publishedAt: events.publishedAt, detectedAt: events.detectedAt, bodyMd: sql<null>`null` };

const RELEASE_SOURCES = PROVIDERS.flatMap((provider) => getProviderMeta(provider).releaseSources);
const of = (provider?: Provider) => (provider ? eq(events.provider, provider) : undefined);

/** The day a row stands under: the stated one, else the one it was first seen on. */
export const updateTime = (row: Pick<ActivityRow, "publishedAt" | "detectedAt">): Date => row.publishedAt ?? row.detectedAt;
export const newestFirst = (rows: readonly ActivityRow[]): ActivityRow[] => [...rows].sort((a, b) => updateTime(b).getTime() - updateTime(a).getTime() || b.id - a.id);

const datedRows = async (db: Database, where: SQL | undefined): Promise<ActivityRow[]> => newestFirst(withReleaseDates(await db.select(LIGHT).from(events).where(where)));
/** Every row of a provider, newest first. */
export const providerRows = (db: Database, provider: Provider) => datedRows(db, of(provider));
/** Every row of the releases of a provider's tool, or of all tools. All, however short the list: which ones are the newest is known only when each has its day. */
export const releaseRows = (db: Database, provider?: Provider) => datedRows(db, and(of(provider), inArray(events.source, provider ? [...getProviderMeta(provider).releaseSources] : RELEASE_SOURCES)));
/** The newest rows that are not releases, which have only their own day. */
export const otherRows = (db: Database, where: SQL | undefined, limit: number): Promise<ActivityRow[]> =>
  db.select(LIGHT).from(events).where(and(notInArray(events.source, RELEASE_SOURCES), where)).orderBy(eventRecencyDesc).limit(limit);

/** Characters of a text that a list reads: it shows at most 280 of them once the Markdown is gone. */
export const PREVIEW_CHARS = 2000;

/** The same rows with their texts, or with the first `chars` characters of them. */
export async function withTexts(db: Database, rows: readonly ActivityRow[], chars?: number): Promise<ActivityRow[]> {
  if (!rows.length) return [];
  const texts = new Map((await db
    .select({ id: events.id, bodyMd: chars ? sql<string | null>`left(${events.bodyMd}, ${chars})` : events.bodyMd })
    .from(events)
    .where(inArray(events.id, rows.map((row) => row.id)))).map((row) => [row.id, row.bodyMd]));
  return rows.map((row) => ({ ...row, bodyMd: texts.get(row.id) ?? null }));
}

/**
 * All rows of the newest updates of a provider, or of all: a release has up to three rows, and none is left behind. What
 * a status page says right now is no update; an incident is.
 */
export async function newestUpdates(db: Database, limit: number, provider?: Provider, chars?: number): Promise<ActivityRow[]> {
  const [releases, others] = await Promise.all([releaseRows(db, provider), otherRows(db, and(of(provider), ne(events.externalId, "current")), limit)]);
  const rows = newestFirst([...releases, ...others]), shown = new Set([...new Set(rows.map(activityKey))].slice(0, limit));
  return withTexts(db, rows.filter((row) => shown.has(activityKey(row))), chars);
}

/** The newest rows of a provider, or of all, with their texts. */
export async function newestRows(db: Database, limit: number, provider?: Provider, chars?: number): Promise<ActivityRow[]> {
  const [releases, others] = await Promise.all([releaseRows(db, provider), otherRows(db, of(provider), limit)]);
  return withTexts(db, newestFirst([...releases, ...others]).slice(0, limit), chars);
}
