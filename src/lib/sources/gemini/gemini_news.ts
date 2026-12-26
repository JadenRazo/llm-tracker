// Tier 2 (30m, deliberate): this is the Gemini *changelog* proxy serving as
// the user-approved NEWS substitute (Google has no single Gemini news feed like
// anthropic.com/news). Because it's the changelog, freshness/latency matters
// more than for a plain marketing news feed, so it sits at 30m rather than the
// 2h news tier — but not 10m (the changelog doesn't move that fast and a
// tighter cadence isn't worth the cost).
//
// Fetches the Gemini API changelog and stores one event per dated section
// (changelog-sections.ts reads them). Body deduped via contentHash; tagged as
// type "news" so it aggregates with other providers' news.

import { and, eq, inArray } from "drizzle-orm";
import { tryGetDb } from "@/lib/db";
import { events } from "@/lib/db/schema";
import { fetchConditional, sha256Hex } from "@/lib/poller/conditional-fetch";
import type { RunResult } from "@/lib/poller/runner";
import type { Provider } from "@/lib/providers";
import type { SourceDescriptor } from "@/lib/sources/registry";
import { parseChangelog } from "./changelog-sections";

const SOURCE_KEY = "gemini_news";
const PROVIDER: Provider = "gemini";
const CHANGELOG_URL = "https://aistudio.google.com/docs/changelog.md";

export async function runGeminiNews(): Promise<RunResult> {
  const res = await fetchConditional(CHANGELOG_URL, SOURCE_KEY);

  if (res.unchanged) {
    return { inserted: 0, updated: 0, skipped: 0, status: "unchanged", etag: res.etag, lastModified: res.lastModified };
  }
  if (!res.body || res.status >= 400) {
    throw new Error(`Gemini API changelog returned status ${res.status}`);
  }

  const sections = parseChangelog(res.body);
  // When Google added anchors to its date headings, this source went on reporting "ok" with nothing
  // in it. An empty result is a failure, so that it is seen.
  if (sections.length === 0) throw new Error("Gemini API changelog: no dated sections found, its headings may have changed");
  const db = tryGetDb();
  if (!db) return { inserted: 0, updated: 0, skipped: 1, status: "skipped" };

  const ids = sections.map((section) => section.id);
  const existingRows = await db
    .select({ id: events.id, externalId: events.externalId, contentHash: events.contentHash })
    .from(events)
    .where(and(eq(events.source, SOURCE_KEY), inArray(events.externalId, ids)));
  const existing = new Map(existingRows.map((r) => [r.externalId, { id: r.id, contentHash: r.contentHash }]));

  const toInsert: Array<typeof events.$inferInsert> = [];
  const toUpdate: Array<{ id: number; title: string; url: string; body: string; hash: string }> = [];
  let skipped = 0;

  for (const section of sections) {
    const externalId = section.id;
    const hash = sha256Hex(section.body);
    const prior = existing.get(externalId);
    if (!prior) {
      toInsert.push({
        source: SOURCE_KEY,
        type: "news",
        externalId,
        title: section.title,
        bodyMd: section.body,
        url: section.url,
        contentHash: hash,
        publishedAt: section.publishedAt,
        provider: PROVIDER,
      });
    } else if (prior.contentHash !== hash) {
      toUpdate.push({ id: prior.id, title: section.title, url: section.url, body: section.body, hash });
    } else {
      skipped++;
    }
  }

  let inserted = 0;
  let updated = 0;

  if (toInsert.length > 0) {
    const insertedRows = await db
      .insert(events)
      .values(toInsert)
      .onConflictDoNothing({ target: [events.source, events.externalId] })
      .returning({ id: events.id });
    inserted = insertedRows.length;
    skipped += toInsert.length - insertedRows.length;
  }
  for (const u of toUpdate) {
    await db
      .update(events)
      .set({ title: u.title, url: u.url, bodyMd: u.body, contentHash: u.hash, detectedAt: new Date() })
      .where(eq(events.id, u.id));
    updated++;
  }

  return {
    inserted,
    updated,
    skipped,
    status: "ok",
    etag: res.etag,
    lastModified: res.lastModified,
  };
}

export const geminiNewsSource: SourceDescriptor = {
  key: SOURCE_KEY,
  provider: PROVIDER,
  tier: 2,
  run: runGeminiNews,
};
