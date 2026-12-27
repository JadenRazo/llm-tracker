// What the two readers of a lab's status page (Claude, OpenAI) share.
//
// summary.json names an incident only while it is open. One that is solved drops out of it, so its last note
// ("Monitoring", "Identified") stayed in our table for good, and the site showed solved incidents as open ones.
// So each run looks at the incidents stored as open: those the summary no longer names get their end from
// incidents.json, the lab's list of its latest incidents.

import { and, eq, ne, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "@/lib/db";
import { events } from "@/lib/db/schema";
import { fetchConditional } from "@/lib/poller/conditional-fetch";

// Upstream is untrusted. .passthrough() so unknown Statuspage fields don't reject a valid payload.
export const statusIncidentSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    status: z.string(),
    impact: z.string(),
    shortlink: z.string().optional(),
    created_at: z.string(),
    updated_at: z.string(),
    resolved_at: z.string().nullable().optional(),
    incident_updates: z
      .array(
        z
          .object({ body: z.string(), created_at: z.string(), status: z.string() })
          .passthrough(),
      )
      .optional(),
  })
  .passthrough();
export type StatusIncident = z.infer<typeof statusIncidentSchema>;

const incidentListSchema = z.object({ incidents: z.array(statusIncidentSchema) }).passthrough();

/** The notes of an incident as they are stored; src/lib/incidents.ts reads them. */
export function renderIncidentBody(incident: StatusIncident): string {
  const updates = incident.incident_updates ?? [];
  const lines = updates
    .slice()
    .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime())
    .map((u) => `- **${u.status}** (${u.created_at}): ${u.body.trim()}`);
  return [`_Impact: ${incident.impact} · Status: ${incident.status}_`, "", ...lines].join("\n");
}

/** Notes that end the matter. "over": the lab no longer names the incident anywhere, and nobody told us when it ended. */
const ENDED = "^_Impact: [^\\n]* · Status: (resolved|postmortem|completed|over)_";

export interface StoredIncident {
  id: number;
  externalId: string;
  bodyMd: string | null;
}

export async function storedOpenIncidents(db: Database, source: string): Promise<StoredIncident[]> {
  return db
    .select({ id: events.id, externalId: events.externalId, bodyMd: events.bodyMd })
    .from(events)
    .where(and(eq(events.source, source), ne(events.externalId, "current"), sql`${events.bodyMd} !~ ${ENDED}`));
}

/** The lab's list of its latest incidents, open or not, by id. Throws when it cannot be read. */
export async function readIncidentList(url: string, source: string): Promise<Map<string, StatusIncident>> {
  // Read whole each time: the validators on record belong to the summary.
  const res = await fetchConditional(url, source, { cacheHeaders: {} });
  if (!res.body || res.status >= 400) throw new Error(`${url} returned status ${res.status}`);
  let raw: unknown;
  try {
    raw = JSON.parse(res.body);
  } catch {
    throw new Error(`${url} returned non-JSON body`);
  }
  const parsed = incidentListSchema.safeParse(raw);
  if (!parsed.success) throw new Error(`${url} has another form: ${parsed.error.issues[0]?.path.join(".")} ${parsed.error.issues[0]?.message}`);
  return new Map(parsed.data.incidents.map((incident) => [incident.id, incident]));
}

/** Writes the end of incidents that are stored as open and that the summary no longer names. Returns how many rows changed. */
export async function endIncidents(
  db: Database,
  gone: readonly StoredIncident[],
  list: ReadonlyMap<string, StatusIncident>,
  link: (incident: StatusIncident) => string,
): Promise<number> {
  let updated = 0;
  for (const row of gone) {
    const incident = list.get(row.externalId);
    // The list holds the latest incidents only. An older one is over as well, but its end is not on record.
    const bodyMd = incident ? renderIncidentBody(incident) : row.bodyMd?.replace(/^(_Impact: .* · Status: ).*_$/m, "$1over_");
    if (!bodyMd || bodyMd === row.bodyMd) continue;
    // detectedAt stays: nothing new was found, the incident ended.
    await db.update(events).set(incident ? { bodyMd, url: link(incident) } : { bodyMd }).where(eq(events.id, row.id));
    updated++;
  }
  return updated;
}
