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

/** The same rows, with a recorded day where the source stated none. */
export const withRecordedDates = <Row extends Pick<ActivityRow, "provider" | "source" | "title" | "externalId" | "publishedAt">>(rows: readonly Row[]): Row[] =>
  rows.map((row) => (row.publishedAt ? row : { ...row, publishedAt: recordedRelease(row.provider, cliVersion(row)) }));
