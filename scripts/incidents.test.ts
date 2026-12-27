// Solved incidents: what the two status readers store when one is over, and how a stored one is told. No network, no database.
import assert from "node:assert/strict";
import { test } from "node:test";
import { incidentSummary } from "@/lib/incidents";
import { runAnthropicStatus } from "@/lib/sources/claude/anthropic_status";
import { runOpenaiStatus } from "@/lib/sources/openai/openai_status";
import { resetDatabase, state } from "./fixtures/catalog-database";

type Update = [state: string, at: string, text: string];
const incident = (id: string, impact: string, updates: Update[]) => ({
  id, name: `Incident ${id}`, impact, status: updates.at(-1)![0], created_at: updates[0]![1], updated_at: updates.at(-1)![1],
  // The labs send the newest update first.
  incident_updates: updates.map(([status, created_at, body]) => ({ status, created_at, body })).reverse(),
});
const notes = (impact: string, status: string, ...updates: Update[]) => [`_Impact: ${impact} · Status: ${status}_`, "", ...updates.map(([was, at, text]) => `- **${was}** (${at}): ${text}`)].join("\n");

/** A status page that answers 304 to its own validator. `list` null: the list of incidents is closed. */
function serve(open: unknown[], list: unknown[] | null) {
  const requests: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input), known = new Headers(init?.headers).get("if-none-match") === '"v1"';
    requests.push(`${new URL(url).pathname}${known ? " if changed" : ""}`);
    if (url.endsWith("/incidents.json")) return list ? Response.json({ incidents: list }) : new Response("closed", { status: 403 });
    return known ? new Response(null, { status: 304 }) : Response.json({ status: { indicator: "none", description: "All Systems Operational" }, incidents: open }, { headers: { etag: '"v1"' } });
  }) as typeof fetch;
  return requests;
}
const CURRENT = [{ id: 1, title: "Status: All Systems Operational", bodyMd: "Indicator: **none**" }];
const changes = () => state.operations.filter((o) => o.kind === "update").map((o) => o.values as { bodyMd?: string; url?: string });
const start: Update = ["investigating", "2026-12-07T10:00:00Z", "We are looking."], end: Update = ["resolved", "2026-12-07T10:51:00Z", "This incident has been resolved."];
const summary = "/api/v2/summary.json", list = "/api/v2/incidents.json";

for (const [name, run, link] of [["anthropic_status", runAnthropicStatus, "https://status.claude.com"], ["openai_status", runOpenaiStatus, "https://status.openai.com/incidents/solved"]] as const) {
  test(`${name}: an incident that the summary no longer names gets its end, and one that it names stays open`, async () => {
    const still = incident("still", "minor", [start]), requests = serve([still], [still, incident("solved", "critical", [start, end])]);
    // Stored as open: one that goes on, one that is over, and one too old for the lab's list. Then the current status and the open rows by id.
    resetDatabase([[{ id: 2, externalId: "still", bodyMd: notes("minor", "investigating", start) }, { id: 3, externalId: "solved", bodyMd: notes("critical", "investigating", start) }, { id: 4, externalId: "old", bodyMd: notes("major", "monitoring", start) }], CURRENT, [{ id: 2, externalId: "still", bodyMd: notes("minor", "investigating", start) }]]);
    const result = await run();
    assert.deepEqual([result.status, result.updated, result.etag], ["ok", 2, '"v1"']);
    assert.deepEqual(changes(), [{ bodyMd: notes("critical", "resolved", start, end), url: link }, { bodyMd: notes("major", "over", start) }]);
    // Read whole: the summary of a quiet week is the same as at the last run, and those three would stay open.
    assert.deepEqual(requests, [summary, list]);
  });

  test(`${name}: while nothing is stored as open, one small question is enough`, async () => {
    const requests = serve([], []);
    resetDatabase([[], [{ etag: '"v1"', lastModified: null }]]);
    assert.equal((await run()).status, "unchanged");
    assert.deepEqual([requests, state.operations], [[`${summary} if changed`], []]);
  });

  test(`${name}: an incident that the list still calls open is not ended`, async () => {
    const later: Update = ["monitoring", "2026-12-07T10:20:00Z", "A fix is out."];
    serve([], [incident("solved", "minor", [start, later])]);
    resetDatabase([[{ id: 3, externalId: "solved", bodyMd: notes("minor", "investigating", start) }], CURRENT]);
    await run();
    assert.deepEqual(changes().map((change) => change.bodyMd), [notes("minor", "monitoring", start, later)]);
  });
}

test("a list that cannot be read ends nothing, and the run does not count as done", async () => {
  const stored = () => resetDatabase([[{ id: 3, externalId: "solved", bodyMd: notes("minor", "investigating", start) }], CURRENT]);
  serve([], null);
  stored();
  await assert.rejects(runAnthropicStatus(), /incidents\.json returned status 403/);
  assert.deepEqual(changes(), []);
  stored();
  const { status, etag } = await runOpenaiStatus();
  assert.deepEqual([status, etag, changes()], ["skipped", undefined, []]);
  // The same for an answer in another form.
  serve([], [{ id: 5 }]);
  stored();
  await assert.rejects(runAnthropicStatus(), /another form/);
});

test("a stored incident is told by its state, and a solved one by its end", () => {
  const at = (time: string) => `2026-12-07T${time}:00Z`;
  for (const [told, body] of [
    ["Monitoring, minor impact. A fix is out.", notes("minor", "monitoring", start, ["monitoring", at("10:20"), "A fix is out."])],
    ["Investigating. We are looking.", notes("none", "investigating", start)],
    // A state of two words, in planned work.
    ["In progress, maintenance impact. It has begun.", notes("maintenance", "in_progress", ["in_progress", at("10:00"), "It has begun."])],
    ["Completed Dec 7 after 2 hours. All servers are new.", notes("maintenance", "completed", ["scheduled", "2026-12-01T00:00:00Z", "Planned."], ["in_progress", at("10:00"), "It has begun."], ["completed", at("12:00"), "All servers are new."])],
    ["Resolved Dec 7 after 51 minutes. Critical impact.", notes("critical", "resolved", start, end)],
    // What the lab adds to the usual sentence stays.
    ["Resolved Dec 7 after 51 minutes. Major impact. Impact occurred from 02:02 PT / 10:02 UTC to 02:40 PT / 10:40 UTC.", notes("major", "resolved", start, ["resolved", at("10:51"), "The issue affecting claude.ai has been resolved. Impact occurred from 02:02 PT / 10:02 UTC to 02:40 PT / 10:40 UTC."])],
    ["Resolved Dec 7 after 51 minutes. Minor impact.", notes("minor", "resolved", start, ["resolved", at("10:51"), "All affected services are operating normally again. We’re sorry for the disruption, and we appreciate your patience."])],
    // Opened again: it ended the second time. A report on the causes days later does not make it longer.
    ["Resolved Dec 7 after 3 hours. Minor impact.", notes("minor", "resolved", start, end, ["investigating", at("11:00"), "Again."], ["resolved", at("13:00"), "This issue has been resolved."])],
    ["Resolved Dec 7 after 51 minutes. Minor impact. The causes.", notes("minor", "postmortem", start, end, ["postmortem", "2026-12-11T09:00:00Z", "The causes."])],
    // Told only once it was solved, and across a new year.
    ["Resolved Dec 7. Minor impact.", notes("minor", "resolved", end)],
    ["Resolved Jan 1, 2027 after 2 hours. Minor impact.", notes("minor", "resolved", ["investigating", "2026-12-31T23:00:00Z", "We are looking."], ["resolved", "2027-01-01T01:00:00Z", "This issue has been resolved."])],
    ["Over. When it ended was not recorded. Critical impact.", notes("critical", "over", start)],
    ["Resolved. Minor impact.", notes("minor", "resolved", ["investigating", "some day", "We are looking."], end)],
    ["Another form.", "Another form."],
    ["", null],
  ] as [string, string | null][]) assert.equal(incidentSummary(body), told);
});
