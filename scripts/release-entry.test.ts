import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { RELEASE_NOTE_CHARS, ReleaseEntry, noteLines, type ReleaseRow } from "@/components/release-entry";

const date = new Date("2026-12-01T12:00:00Z");
const row = (values: Partial<ReleaseRow>): ReleaseRow => ({
  id: 1, source: "claude_code_changelog", title: "v2.1.0", url: "https://example.com/notes/2.1.0",
  externalId: "2.1.0", bodyMd: null, publishedAt: date, detectedAt: date, ...values,
});
const html = (event: ReleaseRow) => renderToStaticMarkup(createElement(ReleaseEntry, { event }));
/** What the page's query hands over: the first RELEASE_NOTE_CHARS characters. */
const fetched = (notes: string) => notes.slice(0, RELEASE_NOTE_CHARS);

// The page is rendered by a function whose response may not exceed 6 MB (6,291,456 bytes). It shows at most 50 rows from
// each of at most three sources. These are the notes that defeat a budget counted in characters of Markdown.
const ROWS = 150, LIMIT = 6_291_456;
const destination = "https://example.com/" + "a".repeat(1_900);
const WORST: Record<string, string> = {
  "reference links": Array.from({ length: 2_000 }, (_, i) => `- Fixed [issue ${i}][ref] in the parser`).join("\n") + `\n\n[ref]: ${destination}\n`,
  "one long line": "word ".repeat(20_000),
  "characters that are escaped": '"&<>\'"'.repeat(20_000),
  "short lines": "- a\n".repeat(20_000),
  "multibyte text": "😀漢字 ".repeat(20_000),
  "nested markup": "> - **[_`x`_](https://example.com/x)** <details><summary>s</summary><table><tr><td>y</td></tr></table></details>\n".repeat(5_000),
  "an unclosed fence": "Intro\n```\n" + "code\n".repeat(20_000),
};

test("release entry: no notes make the page larger than a small fraction of the response limit", () => {
  for (const [name, notes] of Object.entries(WORST)) {
    assert.ok(notes.length > 50_000, name);
    const entry = html(row({ bodyMd: fetched(notes), title: "t".repeat(300), url: "https://example.com/" + "u".repeat(2_028) }));
    // Twice: the framework sends the content a second time inline, for hydration.
    const page = Buffer.byteLength(entry) * ROWS * 2;
    assert.ok(page < LIMIT / 2, `${name}: ${Buffer.byteLength(entry)} bytes an entry, ${page} bytes a page`);
    assert.ok(!entry.includes(destination), name);
  }
});

test("release entry: the first lines of the notes as plain text, and whether they go on", () => {
  assert.deepEqual(noteLines(null), { lines: [], more: false });
  assert.deepEqual(noteLines("## Fixes\n\n- Fixed a **crash** in `parse()`.\n- See [the guide](https://example.com/guide).\n"),
    { lines: ["Fixes", "Fixed a crash in parse().", "See the guide."], more: false });
  // Code spans keep their text exactly; emphasis, escapes, quotes, links and rules do not show as Markdown.
  assert.deepEqual(noteLines([
    "- Added `mcp__github__create_pull_request(repo:acme*)` and `<details>` for snake_case_name and \\_literal\\_",
    "> **Note:** see [the *guide*][g] or ![shot](https://example.com/s.png) <b>here</b>",
    "---", "| --- | :-: |", "[g]: https://example.com/guide", "2. __Bold__ and _soft_ (*both*).",
  ].join("\n")).lines, [
    "Added mcp__github__create_pull_request(repo:acme*) and <details> for snake_case_name and _literal_",
    "Note: see the guide or here",
    "Bold and soft (both).",
  ]);
  // A long line is cut between characters, never inside one.
  assert.deepEqual(noteLines("- " + "a😀".repeat(200)).lines, ["a😀".repeat(140) + "…"]);
  // Fenced code is left out, closed or not.
  assert.deepEqual(noteLines("Before\n```sh\nrm -rf x\n```\nAfter").lines, ["Before", "After"]);
  assert.deepEqual(noteLines("Before\n```sh\nrm -rf x").lines, ["Before"]);
  // More lines than are shown.
  const many = noteLines(Array.from({ length: 11 }, (_, i) => `- change ${i}`).join("\n"));
  assert.equal(many.lines.length, 10);
  assert.equal(many.more, true);
  assert.equal(noteLines(Array.from({ length: 10 }, (_, i) => `- change ${i}`).join("\n")).more, false);
  // A note the query cut: its last, partial line is not shown, and it is marked as going on.
  const cut = noteLines(fetched("- first change\n- " + "x".repeat(5_000)));
  assert.deepEqual(cut, { lines: ["first change"], more: true });
});

test("release entry: the link, the wording when the notes are shortened, and the title when there are none", () => {
  const whole = html(row({ bodyMd: "- Fixed a crash." }));
  assert.match(whole, /<li class="break-words">Fixed a crash\.<\/li>/);
  assert.match(whole, /<a href="https:\/\/example\.com\/notes\/2\.1\.0" target="_blank" rel="noopener noreferrer"[^>]*>source ↗<\/a>/);
  assert.ok(!whole.includes("Shortened here"));
  const shortened = html(row({ bodyMd: fetched(WORST["short lines"]!) }));
  assert.match(shortened, />full notes ↗<\/a>/);
  assert.match(shortened, /Shortened here\. The full notes are at the source link\./);
  const unlinked = html(row({ bodyMd: fetched(WORST["short lines"]!), url: null }));
  assert.ok(!unlinked.includes("<a ") && />Shortened here\.<\/p>/.test(unlinked));
  const bare = html(row({ bodyMd: null }));
  assert.match(bare, />v2\.1\.0<\/p>/);
  assert.match(bare, />source ↗<\/a>/);
  // Notes that strip to nothing fall back to the title too.
  assert.match(html(row({ bodyMd: "```\ncode only\n```" })), />v2\.1\.0<\/p>/);
  // Markup in the notes is text, never structure.
  const hostile = html(row({ bodyMd: 'x <script>alert(1)</script> <img src=x onerror="y"> "quoted" & more\n[click](javascript:alert(1))' }));
  assert.ok(!hostile.includes("<script") && !hostile.includes("<img") && !hostile.includes("javascript:"));
});
