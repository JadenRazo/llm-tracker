// When old versions of a tool came out, from npm. The tracker began in April 2026 and the changelog of Claude Code states
// no dates, so its older versions would otherwise carry the day this tracker first saw them. Read on the server only: the
// list is not for the browser, and nothing here is written to the database.

import claudeCode from "../../content/release-dates/claude-code.json";
import { cliVersion, type ActivityRow } from "@/lib/activity";

const RECORDED: Partial<Record<string, Record<string, string>>> = { claude: claudeCode.versions };

/** The day npm states for a version whose own source states none; null when npm does not have it either. */
export function recordedRelease(provider: string, version: string | null): Date | null {
  const known = RECORDED[provider], on = version && known && Object.hasOwn(known, version) ? known[version] : null;
  return on ? new Date(on) : null;
}

const earlier = <Day extends Date | null>(a: Day, b: Day): Day => (a && (!b || a < b) ? a : b);

/**
 * The same rows, each release under one day: the first that any of its rows states, else the recorded one. When there is
 * neither, it is the first day that any of them was seen, which stays in `detectedAt`: nobody stated it. Every list of
 * releases takes its days from here, and hands over all rows of a release: the first day may stand on one that the list
 * itself does not show.
 */
export function withReleaseDates<Row extends Pick<ActivityRow, "provider" | "source" | "title" | "externalId" | "publishedAt" | "detectedAt">>(rows: readonly Row[]): Row[] {
  const known = rows.map((row) => ({ row, version: cliVersion(row) })), first = new Map<string, Pick<ActivityRow, "publishedAt" | "detectedAt">>();
  const key = (row: Row, version: string) => `${row.provider}:${version}`;
  for (const { row, version } of known) {
    if (!version) continue;
    const { publishedAt, detectedAt } = first.get(key(row, version)) ?? row;
    first.set(key(row, version), { publishedAt: earlier(publishedAt, row.publishedAt), detectedAt: earlier(detectedAt, row.detectedAt) });
  }
  return known.map(({ row, version }) => {
    if (!version) return row;
    const { publishedAt, detectedAt } = first.get(key(row, version))!;
    return { ...row, publishedAt: publishedAt ?? recordedRelease(row.provider, version), detectedAt };
  });
}
