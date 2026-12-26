// The version a stored release row is for: one reader for the release ladder, the update lists and the recorded dates.
import type { Event } from "@/lib/db/schema";

/** A version is shown in headings and used as a key, and it comes from stored text: a longer one is none. */
const MAX_VERSION_CHARS = 80;

// The part behind the hyphen is read whole ("1.2.3-rc-linux" is not "1.2.3-rc"), but for a mark that ends a sentence.
// What follows a "+" names a build of the same version, not another one.
const VERSION_RE = /(?<!\d)\d{1,9}\.\d{1,9}\.\d{1,9}(?!\d)(?:-[\w.-]*[\w-])?/;

/** The version a row is for: from its title, else from its external id. */
export function extractVersion(row: Pick<Event, "title" | "externalId">): string | null {
  const version = row.title.match(VERSION_RE)?.[0] ?? row.externalId.match(VERSION_RE)?.[0];
  return version && version.length <= MAX_VERSION_CHARS ? version : null;
}

/** "0.181.0-alpha.23": everything behind a hyphen is on its way to a release, not one. */
export const isPrerelease = (version: string) => version.includes("-");
