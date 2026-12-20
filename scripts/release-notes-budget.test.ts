import assert from "node:assert/strict";
import { test } from "node:test";
import { notesRenderedInFull, RELEASE_NOTES_BUDGET } from "@/lib/release-notes-budget";

const ev = (id: number, chars: number | null) => ({ id, bodyMd: chars === null ? null : "x".repeat(chars) });

test("release notes: the newest entries are rendered in full until the budget is spent, and nothing after that", () => {
  const groups = [
    { events: [ev(1, 40), ev(2, 40)] },
    { events: [ev(3, 30)] },      // 110 so far: this is the first that does not fit in 100
    { events: [ev(4, 5)] },       // would fit, but comes after the cut
  ];
  assert.deepEqual([...notesRenderedInFull(groups, 100)], [1, 2]);
  assert.deepEqual([...notesRenderedInFull(groups, 110)], [1, 2, 3]);       // exactly the budget fits
  assert.deepEqual([...notesRenderedInFull(groups, 1_000)], [1, 2, 3, 4]);
  assert.deepEqual([...notesRenderedInFull(groups, 39)], []);              // even the first is too long
});

test("release notes: entries without notes cost nothing and are never the cut", () => {
  const groups = [{ events: [ev(1, null), ev(2, 100), ev(3, null)] }, { events: [ev(4, 1), ev(5, null)] }];
  assert.deepEqual([...notesRenderedInFull(groups, 100)], [1, 2, 3]);
  assert.deepEqual([...notesRenderedInFull([], 100)], []);
});

test("release notes: a page the size of the one that failed stays under the response limit", () => {
  // 2026-12-20: 50 versions, two sources with the full notes each (about 15,000 characters an entry),
  // rendered to 7.8 MB at 5.2 bytes of HTML per character plus 0.35 MB of page.
  const groups = Array.from({ length: 50 }, (_, v) => ({ events: [ev(v * 3, null), ev(v * 3 + 1, 15_000), ev(v * 3 + 2, 15_000)] }));
  const full = notesRenderedInFull(groups);
  const rendered = groups.flatMap((g) => g.events).filter((e) => full.has(e.id)).reduce((n, e) => n + (e.bodyMd?.length ?? 0), 0);
  assert.ok(rendered <= RELEASE_NOTES_BUDGET);
  assert.ok(rendered > RELEASE_NOTES_BUDGET - 15_000);                       // the budget is used, not undershot
  const htmlBytes = rendered * 5.2 + 350_000;
  assert.ok(htmlBytes < 6 * 1024 * 1024 / 2, `${htmlBytes} bytes is more than half the 6 MB limit`);
  assert.ok(full.has(1) && !full.has(50 * 3 - 1));                           // newest in full, oldest linked
});
