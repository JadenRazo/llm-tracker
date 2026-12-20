// How much release-note text one releases page renders in full.
//
// The page is rendered per request by a Lambda function, and a Lambda response may not
// exceed 6 MB. On 2026-12-20 the Claude page held 1.5 MB of Markdown (50 versions from two
// sources that both carry the full notes), which rendered to 7.8 MB of HTML in 10 to 15
// seconds. Compressed it was 1.9 MB and passed. Any reader that did not ask for gzip, the
// deploy smoke test among them, received HTTP 500 after the full render.
//
// A count of versions does not bound this: one long set of notes is 48,000 characters and
// the next may be longer. So the bound is on the text itself. Newest versions get their
// notes in full until the budget is spent; every older entry keeps its version, date,
// sources and link, and says where the notes are.

/** Characters of Markdown rendered in full on one page. 400,000 came to about 2.4 MB of
 * HTML at the ratio measured on 2026-12-20 (5.2 bytes of HTML per character, plus the
 * page's fixed 0.35 MB), well under half of the 6 MB limit. */
export const RELEASE_NOTES_BUDGET = 400_000;

interface WithNotes {
  id: number | string;
  bodyMd: string | null;
}

/**
 * The ids of the events whose notes are rendered in full: walking the ladder in display
 * order, every event until the first one that would take the total past the budget.
 * Nothing after that point is rendered in full, even a short one, so a reader never sees
 * notes for an older version under a newer version that has none.
 */
export function notesRenderedInFull<E extends WithNotes>(
  groups: readonly { events: readonly E[] }[],
  budget: number = RELEASE_NOTES_BUDGET,
): Set<E["id"]> {
  const full = new Set<E["id"]>();
  let spent = 0;
  for (const group of groups) {
    for (const event of group.events) {
      const size = event.bodyMd?.length ?? 0;
      if (spent + size > budget) return full;
      spent += size;
      full.add(event.id);
    }
  }
  return full;
}
