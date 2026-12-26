import assert from "node:assert/strict";
import { test } from "node:test";
import { isPageAddress, pageHref, pageNumbers, pageSlice, parsePage } from "@/lib/paging";

test("only a plain page number is a page", () => {
  assert.equal(parsePage("7"), 7);
  for (const raw of [undefined, "", "0", "-1", "1.5", "2e3", " 2", "02", "all", "9999999", ["2", "3"]]) assert.equal(parsePage(raw), 1, String(raw));
  assert.deepEqual([isPageAddress(undefined, 1), isPageAddress("1", 1), isPageAddress("2", 2), isPageAddress("02", 2), isPageAddress(["2", "2"], 2)], [true, false, true, false, false]);
});

test("every row is on exactly one page, also when a link points past the end", () => {
  for (const total of [0, 1, 99, 100, 101, 1490]) {
    const { pages } = pageSlice(total, 100, 1), seen: number[] = [];
    for (let page = 1; page <= pages; page++) { const { offset } = pageSlice(total, 100, page); for (let row = offset; row < Math.min(total, offset + 100); row++) seen.push(row); }
    assert.deepEqual(seen, Array.from({ length: total }, (_, i) => i));
    assert.deepEqual(pageSlice(total, 100, 999), pageSlice(total, 100, pages));
  }
  assert.deepEqual(pageSlice(0, 100, 3), { page: 1, pages: 1, offset: 0 });
});

test("page links name both ends and never skip a single page silently", () => {
  assert.deepEqual(pageNumbers(1, 1), [1]);
  assert.deepEqual(pageNumbers(1, 3), [1, 2, 3]);
  assert.deepEqual(pageNumbers(5, 50), [1, null, 4, 5, 6, null, 50]);
  assert.deepEqual(pageNumbers(4, 7), [1, 2, 3, 4, 5, 6, 7]);
  assert.equal(pageHref("/claude/releases", 1), "/claude/releases");
  assert.equal(pageHref("/claude/releases", 2), "/claude/releases?page=2");
  assert.equal(pageHref("/claude/releases?pre=1", 3), "/claude/releases?pre=1&page=3");
});
