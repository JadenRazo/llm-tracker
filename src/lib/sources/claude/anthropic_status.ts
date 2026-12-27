// Polls status.claude.com for current status + active/recent incidents.
// - Upserts one "current_status" event that reflects the aggregate indicator.
// - Upserts one event per incident id.
// - Ends stored incidents that the status page no longer lists as open.

import { and, eq, inArray } from "drizzle-orm";
import { tryGetDb } from "@/lib/db";
import { events } from "@/lib/db/schema";
import { fetchConditional } from "@/lib/poller/conditional-fetch";
import type { RunResult } from "@/lib/poller/runner";
import type { Provider } from "@/lib/providers";
import type { SourceDescriptor } from "@/lib/sources/registry";
import { endIncidents, readIncidentList, renderIncidentBody, storedOpenIncidents, type StatusIncident } from "@/lib/sources/status-page-shared";

const SOURCE_KEY = "anthropic_status";
const PROVIDER: Provider = "claude";
const SUMMARY_URL = "https://status.claude.com/api/v2/summary.json";
const INCIDENTS_URL = "https://status.claude.com/api/v2/incidents.json";
const STATUS_PAGE = "https://status.claude.com";

interface StatusSummary {
  page?: { url?: string };
  status?: { indicator?: string; description?: string };
  incidents?: StatusIncident[];
  scheduled_maintenances?: StatusIncident[];
}

const incidentLink = (incident: StatusIncident) => incident.shortlink ?? STATUS_PAGE;

export async function runAnthropicStatus(): Promise<RunResult> {
  const db = tryGetDb();
  // An incident stored as open may be over by now. Then the summary is read whole, even if it has not changed since.
  const open = db ? await storedOpenIncidents(db, SOURCE_KEY) : [];
  const res = await fetchConditional(SUMMARY_URL, SOURCE_KEY, open.length > 0 ? { cacheHeaders: {} } : {});

  if (res.unchanged) {
    return { inserted: 0, updated: 0, skipped: 0, status: "unchanged", etag: res.etag, lastModified: res.lastModified };
  }
  if (!res.body || res.status >= 400) {
    throw new Error(`status.claude.com returned status ${res.status}`);
  }

  let data: StatusSummary;
  try {
    data = JSON.parse(res.body) as StatusSummary;
  } catch {
    throw new Error("status.claude.com returned non-JSON body");
  }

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
  const allIncidents: StatusIncident[] = [
    ...(data.incidents ?? []),
    ...(data.scheduled_maintenances ?? []),
  ];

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
        toInsert.push({
          source: SOURCE_KEY,
          type: "incident",
          externalId: incident.id,
          title: incident.name,
          bodyMd: body,
          url,
          publishedAt: new Date(incident.created_at),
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

  const listed = new Set(allIncidents.map((i) => i.id));
  const gone = open.filter((row) => !listed.has(row.externalId));
  if (gone.length > 0) updated += await endIncidents(db, gone, await readIncidentList(INCIDENTS_URL, SOURCE_KEY), incidentLink);

  return {
    inserted,
    updated,
    skipped: 0,
    status: "ok",
    etag: res.etag,
    lastModified: res.lastModified,
  };
}

export const anthropicStatusSource: SourceDescriptor = {
  key: SOURCE_KEY,
  provider: PROVIDER,
  tier: 1,
  run: runAnthropicStatus,
};
