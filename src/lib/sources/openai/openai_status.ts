// Polls status.openai.com for current status + active/recent incidents.
//
// Verified during Phase 2.2: https://status.openai.com/api/v2/summary.json is
// an open Statuspage endpoint (HTTP 200, same schema as Anthropic's). We mirror
// claude/anthropic_status.ts exactly. If the endpoint later closes (403/non-
// JSON), we return status "skipped" with a logged reason rather than throwing —
// a closed upstream must not error the poller or fabricate data.
//
// Stored incidents that the status page no longer lists as open get their end from incidents.json.

import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { tryGetDb } from "@/lib/db";
import { events } from "@/lib/db/schema";
import { fetchConditional } from "@/lib/poller/conditional-fetch";
import type { RunResult } from "@/lib/poller/runner";
import type { Provider } from "@/lib/providers";
import type { SourceDescriptor } from "@/lib/sources/registry";
import { endIncidents, readIncidentList, renderIncidentBody, statusIncidentSchema, storedOpenIncidents, type StatusIncident } from "@/lib/sources/status-page-shared";

const SOURCE_KEY = "openai_status";
const PROVIDER: Provider = "openai";
const SUMMARY_URL = "https://status.openai.com/api/v2/summary.json";
const INCIDENTS_URL = "https://status.openai.com/api/v2/incidents.json";
const STATUS_PAGE = "https://status.openai.com";

// Cap incidents persisted per run. Statuspage summary.json normally carries a
// handful of active/scheduled items; a malformed or hostile upstream returning
// thousands must not balloon a single batch insert.
const MAX_INCIDENTS = 200;

// Upstream is untrusted (open Statuspage endpoint). Validate the shape we read
// before touching the DB; on failure we soft-skip (never throw, never write).
// .passthrough() so unknown Statuspage fields don't reject a valid payload.
const statusSummarySchema = z
  .object({
    page: z.object({ url: z.string().optional() }).passthrough().optional(),
    status: z
      .object({ indicator: z.string().optional(), description: z.string().optional() })
      .passthrough()
      .optional(),
    incidents: z.array(statusIncidentSchema).optional(),
    scheduled_maintenances: z.array(statusIncidentSchema).optional(),
  })
  .passthrough();

type StatusSummary = z.infer<typeof statusSummarySchema>;

/** This page gives its incidents no short link, but each one has an address of its own. */
const incidentLink = (incident: StatusIncident) => incident.shortlink ?? `${STATUS_PAGE}/incidents/${encodeURIComponent(incident.id)}`;

export async function runOpenaiStatus(): Promise<RunResult> {
  const db = tryGetDb();
  // An incident stored as open may be over by now. Then the summary is read whole, even if it has not changed since.
  const open = db ? await storedOpenIncidents(db, SOURCE_KEY) : [];
  const res = await fetchConditional(SUMMARY_URL, SOURCE_KEY, open.length > 0 ? { cacheHeaders: {} } : {});

  if (res.unchanged) {
    return { inserted: 0, updated: 0, skipped: 0, status: "unchanged", etag: res.etag, lastModified: res.lastModified };
  }
  // Soft-skip (don't throw) if the endpoint has closed since verification.
  if (!res.body || res.status >= 400) {
    // eslint-disable-next-line no-console
    console.warn(`[${SOURCE_KEY}] status.openai.com summary.json returned ${res.status} — skipping (no fallback data fabricated)`);
    return { inserted: 0, updated: 0, skipped: 1, status: "skipped" };
  }

  let raw: unknown;
  try {
    raw = JSON.parse(res.body);
  } catch {
    // eslint-disable-next-line no-console
    console.warn(`[${SOURCE_KEY}] status.openai.com returned non-JSON body — skipping`);
    return { inserted: 0, updated: 0, skipped: 1, status: "skipped" };
  }

  const parsed = statusSummarySchema.safeParse(raw);
  if (!parsed.success) {
    // eslint-disable-next-line no-console
    console.warn(
      `[${SOURCE_KEY}] summary.json failed schema validation — skipping:`,
      parsed.error.issues.slice(0, 3),
    );
    return { inserted: 0, updated: 0, skipped: 1, status: "skipped" };
  }
  const data: StatusSummary = parsed.data;

  if (!db) return { inserted: 0, updated: 0, skipped: 1, status: "skipped" };

  let inserted = 0;
  let updated = 0;

  // ---- current overall status ----
  const indicator = data.status?.indicator ?? "unknown";
  const description = data.status?.description ?? "Unknown";
  const currentTitle = `Status: ${description}`;
  const currentBody = `Indicator: **${indicator}**`;
  const existingCurrent = await db
    .select({ id: events.id, title: events.title, bodyMd: events.bodyMd })
    .from(events)
    .where(and(eq(events.source, SOURCE_KEY), eq(events.externalId, "current")))
    .limit(1);

  if (existingCurrent.length === 0) {
    await db.insert(events).values({
      source: SOURCE_KEY,
      type: "status",
      externalId: "current",
      title: currentTitle,
      bodyMd: currentBody,
      url: STATUS_PAGE,
      provider: PROVIDER,
    });
    inserted++;
  } else if (existingCurrent[0]!.title !== currentTitle || existingCurrent[0]!.bodyMd !== currentBody) {
    await db
      .update(events)
      .set({ title: currentTitle, bodyMd: currentBody, detectedAt: new Date() })
      .where(eq(events.id, existingCurrent[0]!.id));
    updated++;
  }

  // ---- incidents (active + scheduled) ----
  // Bound the per-run set so a malformed/hostile upstream can't drive an
  // unbounded batch insert (see MAX_INCIDENTS).
  const listed: StatusIncident[] = [
    ...(data.incidents ?? []),
    ...(data.scheduled_maintenances ?? []),
  ];
  const allIncidents = listed.slice(0, MAX_INCIDENTS);

  if (allIncidents.length > 0) {
    const ids = allIncidents.map((i) => i.id);
    const priorRows = await db
      .select({ id: events.id, externalId: events.externalId, bodyMd: events.bodyMd })
      .from(events)
      .where(and(eq(events.source, SOURCE_KEY), inArray(events.externalId, ids)));
    const prior = new Map(priorRows.map((r) => [r.externalId, { id: r.id, bodyMd: r.bodyMd }]));

    const toInsert: Array<typeof events.$inferInsert> = [];
    const toUpdate: Array<{ id: number; body: string }> = [];

    for (const incident of allIncidents) {
      const body = renderIncidentBody(incident);
      const url = incidentLink(incident);
      const existing = prior.get(incident.id);
      if (!existing) {
        // Guard against a malformed upstream date (siblings fall back to null
        // and let detectedAt stand in).
        const createdAt = new Date(incident.created_at);
        const publishedAt = Number.isNaN(createdAt.getTime()) ? null : createdAt;
        toInsert.push({
          source: SOURCE_KEY,
          type: "incident",
          externalId: incident.id,
          title: incident.name,
          bodyMd: body,
          url,
          publishedAt,
          provider: PROVIDER,
        });
      } else if (existing.bodyMd !== body) {
        toUpdate.push({ id: existing.id, body });
      }
    }

    if (toInsert.length > 0) {
      const insertedRows = await db
        .insert(events)
        .values(toInsert)
        .onConflictDoNothing({ target: [events.source, events.externalId] })
        .returning({ id: events.id });
      inserted += insertedRows.length;
    }
    for (const u of toUpdate) {
      await db.update(events).set({ bodyMd: u.body, detectedAt: new Date() }).where(eq(events.id, u.id));
      updated++;
    }
  }

  const listedIds = new Set(listed.map((i) => i.id));
  const gone = open.filter((row) => !listedIds.has(row.externalId));
  if (gone.length > 0) {
    let list;
    try {
      list = await readIncidentList(INCIDENTS_URL, SOURCE_KEY);
    } catch (err) {
      // A closed upstream is a skip here too. Those incidents stay stored as open, so the next run tries again.
      // eslint-disable-next-line no-console
      console.warn(`[${SOURCE_KEY}] ended incidents stay as they are:`, err instanceof Error ? err.message : err);
      return { inserted, updated, skipped: gone.length, status: "skipped" };
    }
    updated += await endIncidents(db, gone, list, incidentLink);
  }

  return {
    inserted,
    updated,
    skipped: 0,
    status: "ok",
    etag: res.etag,
    lastModified: res.lastModified,
  };
}

export const openaiStatusSource: SourceDescriptor = {
  key: SOURCE_KEY,
  provider: PROVIDER,
  // Tier 1 (10m): cheap Statuspage summary.json, time-sensitive — aligned with
  // the claude/anthropic_status sibling (also tier 1).
  tier: 1,
  run: runOpenaiStatus,
};
