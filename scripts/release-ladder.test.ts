import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ReleaseLadder } from "@/components/release-ladder";
import { extractVersion } from "@/lib/version";
import { PAGE_BUDGET, RELEASE_NOTE_CHARS, groupByVersion, ladderView, noteLines, pageCost, type GroupView, type ReleaseRow } from "@/lib/release-ladder";

const date = new Date("2026-12-01T12:00:00Z");
let nextId = 1;
const row = (values: Partial<ReleaseRow>): ReleaseRow => ({
  id: nextId++, source: "claude_code_changelog", title: "v2.1.0", url: "https://example.com/notes/2.1.0",
  externalId: "2.1.0", bodyMd: null, bodyCut: false, publishedAt: date, detectedAt: date, ...values,
});
const SOURCES = ["npm_claude_code", "claude_code_changelog", "github_releases_claude_code"];
const html = (groups: GroupView[]) => renderToStaticMarkup(createElement(ReleaseLadder, { provider: "claude", groups }));
/** More than three times a page: the budget holds for far more than one page asks of it. */
const MANY = 50;
const view = (rows: ReleaseRow[], budget?: number) => ladderView(groupByVersion(rows).slice(0, MANY), budget);
/** What the page's query hands over for a note. */
const fetched = (notes: string) => ({ bodyMd: Array.from(notes).slice(0, RELEASE_NOTE_CHARS).join(""), bodyCut: Array.from(notes).length > RELEASE_NOTE_CHARS });

// The response of the function that renders the page may not exceed 6 MB (6,291,456 bytes). The page sends its text
// twice, in the HTML and in an inline copy, and the function's adapter may encode the whole body once more. A full page
// of the worst stored values must therefore stay under 3 MB by this count: the HTML as rendered, its markup again twice
// over for the inline copy, and the budget for the text.
const LIMIT = 3_000_000;
/** A page of 50 versions from three sources, every stored value as long as its column allows. */
function fullPage(line: (version: number, source: number, n: number) => string, url: string, title: string): ReleaseRow[] {
  return Array.from({ length: 50 }, (_, v) => SOURCES.map((source, s) => row({
    source, title: `${title} v9.9.${v}-${"z".repeat(70)}`, externalId: "none", url,
    ...fetched(Array.from({ length: 400 }, (_, n) => line(v, s, n)).join("\n")),
  }))).flat();
}
const WORST: Record<string, (v: number, s: number, n: number) => string> = {
  "ampersands": (v, s, n) => `- a${v}.${s}.${n} ${"&".repeat(290)}`,
  "quotes": (v, s, n) => `- a${v}.${s}.${n} ${'"'.repeat(290)}`,
  "apostrophes and angle brackets": (v, s, n) => `- a${v}.${s}.${n} ${"'>".repeat(145)}`,
  "backslashes": (v, s, n) => `- a${v}.${s}.${n} ${"\\\\".repeat(290)}`,
  "multibyte text": (v, s, n) => `- a${v}.${s}.${n} ${"😀漢".repeat(145)}`,
  "short lines": (v, s, n) => `- a${v}.${s}.${n}`,
  "the same notes from every source": (v, _s, n) => `- a${v}.${n} ${"&".repeat(290)}`,
};

test("release ladder: a full page of the worst stored values stays far below the response limit", () => {
  const LINKS = { long: "https://example.com/?" + "&".repeat(279), short: "https://example.com/a" };
  const TITLES = { plain: "t".repeat(5_000), escaped: "t" + "&".repeat(5_000) };
  const pages = Object.entries(WORST).flatMap(([name, line]) => [
    [name, fullPage(line, LINKS.long, TITLES.plain)] as const,
    [name + ", short links, escaped titles", fullPage(line, LINKS.short, TITLES.escaped)] as const,
  ]);
  // The page with the most markup: as many list items as the budget allows.
  pages.push(["only short lines and short links", fullPage((v, s, n) => `- a${v}.${s}.${n}`, LINKS.short, "t")]);
  for (const [name, rows] of pages) {
    const groups = view(rows);
    assert.equal(groups.length, 50, name);
    assert.equal(groups.reduce((n, g) => n + g.entries.length, 0), 150, name);
    // Every string the page shows was charged, and the charges fit the budget.
    const text = groups.flatMap((g) => [...Array.from({ length: 3 + g.entries.length }, () => g.version), ...g.entries.flatMap((e) => [e.url ?? "", e.title, ...e.lines])]);
    const charged = text.reduce((n, s) => n + pageCost(s), 0) + 160 * groups.reduce((n, g) => n + g.entries.reduce((m, e) => m + e.lines.length, 0), 0);
    assert.ok(charged <= PAGE_BUDGET, `${name}: ${charged} charged`);
    // The markup around the text: the same page with every string emptied.
    const emptied = groups.map((g) => ({ ...g, entries: g.entries.map((e) => ({ ...e, title: "", lines: e.lines.map(() => "") })) }));
    const markup = Buffer.byteLength(html(emptied)), rendered = Buffer.byteLength(html(groups));
    assert.ok(rendered - markup <= charged, `${name}: the text took ${rendered - markup} bytes of HTML, ${charged} were charged`);
    assert.ok(rendered + 2 * markup + PAGE_BUDGET < LIMIT, `${name}: ${rendered} bytes of HTML, ${markup} of them markup`);
  }
});

test("release ladder: pageCost stands above what a character costs in the HTML and in the inline copy", () => {
  // The inline copy is JSON inside a JSON string, with &, < and > each written as a six-byte escape.
  const inline = (s: string) => Buffer.byteLength(JSON.stringify(JSON.stringify(s)).slice(3, -3).replace(/[&<>]/g, "x".repeat(6)));
  const inHtml = (s: string) => Buffer.byteLength(renderToStaticMarkup(createElement("p", null, s))) - 7;
  for (const s of ["plain text", "&&&&", "<<>>", '""""', "''''", "\\\\\\\\", "😀漢é", "a&b<c>d\"e'f\\g"]) {
    assert.ok(pageCost(s) >= inHtml(s) + inline(s), `${JSON.stringify(s)}: ${pageCost(s)} charged, ${inHtml(s)} + ${inline(s)} sent`);
  }
});

test("release ladder: the budget is spent on the newest versions first, and an entry it cuts says so and keeps its link", () => {
  const rows = [3, 2, 1].flatMap((v) => [row({ title: `v1.0.${v}`, externalId: "none", bodyMd: Array.from({ length: 30 }, (_, n) => `- change ${v}.${n}`).join("\n") })]);
  const all = view(rows);
  assert.deepEqual(all.map((g) => [g.version, g.entries[0]!.lines.length, g.entries[0]!.more]), [["1.0.3", 30, false], ["1.0.2", 30, false], ["1.0.1", 30, false]]);
  const tight = view(rows, 6_000);
  assert.equal(tight[0]!.entries[0]!.lines.length, 30);
  assert.ok(tight[1]!.entries[0]!.lines.length < 30 && tight[1]!.entries[0]!.more);
  assert.deepEqual([tight[2]!.entries[0]!.lines.length, tight[2]!.entries[0]!.more, tight[2]!.entries[0]!.url], [0, true, "https://example.com/notes/2.1.0"]);
  const markup = html(tight);
  assert.match(markup, /full notes<span class="sr-only"> for v1\.0\.1, [^<]+, opens in a new tab<\/span><span aria-hidden="true"> ↗<\/span>/);
  assert.match(markup, /Shortened here\. The link above has the full notes\./);
  // With no budget at all the page still names every version.
  assert.deepEqual(view(rows, 0).map((g) => g.version), ["1.0.3", "1.0.2", "1.0.1"]);
});

test("release ladder: notes that another source of the same version already shows are shown once", () => {
  const notes = "- Added a flag\n- Fixed a crash\n- Faster start";
  const [g] = view([
    row({ source: "npm_claude_code", bodyMd: null }),
    row({ source: "claude_code_changelog", bodyMd: notes }),
    row({ source: "github_releases_claude_code", bodyMd: "## What's changed\n\n" + notes }),
  ]);
  assert.deepEqual(g!.entries.map((e) => [e.source, e.lines.length, e.sameAs]), [
    ["npm_claude_code", 0, null], ["claude_code_changelog", 0, "github_releases_claude_code"], ["github_releases_claude_code", 4, null],
  ]);
  assert.match(html([g!]), /These notes are shown under [^<,]+\.<\/p>/);
  // Long notes, one copy under a heading the other lacks: still one copy, and it says so.
  const long = Array.from({ length: 60 }, (_, n) => `- change ${n}`).join("\n");
  const [l] = view([row({ source: "claude_code_changelog", bodyMd: long }), row({ source: "github_releases_claude_code", bodyMd: "## What's changed\n\n" + long })]);
  // A heading does not use up one of the 40 lines, so the copy under a heading is the fuller one and the other folds into it whole.
  assert.deepEqual(l!.entries.map((e) => [e.lines.length, e.more, e.sameAs, e.apart]), [[0, true, "github_releases_claude_code", 0], [41, true, null, 0]]);
  // The folded copy is itself shortened: it says so, under what it points to.
  assert.match(html([l!]), /These notes are shown under [^<,]+\.<\/p><p[^>]*>Shortened here\. The link above has the full notes\.<\/p>/);
  // Headings are held to ten of their own; past that the note says it goes on.
  const headed = noteLines(Array.from({ length: 12 }, (_, n) => `## Part ${n}\n- change ${n}`).join("\n"));
  assert.deepEqual([headed.lines.length, headed.headings.length, headed.more], [22, 10, true]);
  // A heading only the folded entry has is a line like any other: it is shown. It does not decide whether notes are the same.
  const [w] = view([
    row({ source: "claude_code_changelog", bodyMd: notes }),
    row({ source: "github_releases_claude_code", bodyMd: "## Do not use this release: it was pulled\n- Added a flag\n- Fixed a crash" }),
  ]);
  assert.deepEqual(w!.entries.map((e) => [e.lines, e.sameAs, e.apart]), [
    [["Added a flag", "Fixed a crash", "Faster start"], null, 0], [["Do not use this release: it was pulled"], "claude_code_changelog", 1],
  ]);
  assert.match(html([w!]), /apart from:<\/p><ul[^>]*><li class="break-words">Do not use this release: it was pulled<\/li>/);
  // Headings over one line of its own are not "the same notes" as longer notes they share nothing with.
  const [b] = view([
    row({ source: "claude_code_changelog", bodyMd: notes }),
    row({ source: "github_releases_claude_code", bodyMd: "## What's changed\n### Breaking\n- Removed --legacy" }),
  ]);
  assert.deepEqual(b!.entries.map((e) => [e.lines.length, e.sameAs]), [[3, null], [3, null]]);
  // Notes that are only headings are shown as they are.
  const [h] = view([row({ source: "claude_code_changelog", bodyMd: notes }), row({ source: "github_releases_claude_code", bodyMd: "## What's changed" })]);
  assert.deepEqual(h!.entries.map((e) => [e.lines.length, e.sameAs]), [[3, null], [1, null]]);
  // Where the budget cut the entry that is pointed to, the entry pointing to it says it is shortened and names the full
  // notes. Its own lines are not all on the page, so it does not say they are shown there.
  const big = Array.from({ length: 30 }, (_, n) => `- change number ${n} of this version`).join("\n");
  const [c] = view([row({ source: "claude_code_changelog", bodyMd: big }), row({ source: "github_releases_claude_code", bodyMd: big + "\n- one more" })], 3_000);
  assert.ok(c!.entries[1]!.lines.length < 31 && c!.entries[1]!.more);
  assert.deepEqual([c!.entries[0]!.sameAs, c!.entries[0]!.lines.length, c!.entries[0]!.more, c!.entries[0]!.sameHidden], ["github_releases_claude_code", 0, true, true]);
  assert.ok(!html([c!]).includes("These notes are shown under"));
  assert.equal(html([c!]).match(/full notes<span class="sr-only">/g)!.length, 2);
  // Where the page had no room for any of those lines, the sentence does not claim they are shown.
  const [n] = view([row({ source: "claude_code_changelog", bodyMd: big }), row({ source: "github_releases_claude_code", bodyMd: big + "\n- one more" })], 0);
  assert.deepEqual([n!.entries[1]!.lines.length, n!.entries[0]!.sameAs, n!.entries[0]!.sameHidden, n!.entries[0]!.more], [0, "github_releases_claude_code", true, true]);
  assert.match(html([n!]), /These notes are among the notes from [^<,]+\.<\/p><p[^>]*>Shortened here\.<\/p>/);   // no room for the link either
  assert.ok(!html([n!]).includes("These notes are shown under"));
  // The same where the other entry shows lines, but none of these: its own highlights, or only its heading.
  for (const [lead, budget] of [["- Highlight: A\n- Highlight: B\n- Highlight: C\n", 800], ["## What's changed\n\n", 500]] as const) {
    const [r] = view([row({ source: "claude_code_changelog", bodyMd: big }), row({ source: "github_releases_claude_code", bodyMd: lead + big })], budget);
    const [folded, shown] = r!.entries;
    assert.ok(shown!.lines.length > 0 && !shown!.lines.some((line) => line.startsWith("change number")), "the other entry shows only lines of its own");
    assert.deepEqual([folded!.sameAs, folded!.lines.length, folded!.more, folded!.sameHidden], ["github_releases_claude_code", 0, true, true]);
    assert.ok(!html([r!]).includes("These notes are shown under"));
  }
  // The other entry cut only in lines of its own: every line of these notes is on the page, and that is what is said.
  const [own] = view([row({ source: "claude_code_changelog", bodyMd: "- a first change\n- a second change\n- a third change" }),
    row({ source: "github_releases_claude_code", bodyMd: "- a first change\n- a second change\n- a third change\n" + Array.from({ length: 45 }, (_, k) => `- extra ${k}`).join("\n") })]);
  assert.deepEqual([own!.entries[1]!.more, own!.entries[0]!.sameAs, own!.entries[0]!.more, own!.entries[0]!.sameHidden], [true, "github_releases_claude_code", false, false]);
  assert.match(html([own!]), /These notes are shown under [^<,]+\.<\/p>/);
  // A line that only the folded entry holds is shown, not counted: nothing a source says is left off the page.
  const shared = Array.from({ length: 5 }, (_, n) => `- change ${n}`).join("\n");
  const [y] = view([
    row({ source: "claude_code_changelog", bodyMd: shared + "\n- Yanked: upgrade to 2.1.1" }),
    row({ source: "github_releases_claude_code", bodyMd: "## What's changed\n\n" + shared + "\n\n**Full Changelog**: https://example.com/compare/a...b" }),
  ]);
  assert.deepEqual(y!.entries.map((e) => [e.lines.length, e.sameAs, e.apart]), [[1, "github_releases_claude_code", 1], [7, null, 0]]);
  assert.deepEqual(y!.entries[0]!.lines, ["Yanked: upgrade to 2.1.1"]);
  assert.match(html([y!]), /These notes are shown under [^<,]+, apart from:<\/p><ul[^>]*><li class="break-words">Yanked: upgrade to 2\.1\.1<\/li><\/ul>/);
  // With no room left for those lines they are counted, and the entry does not say its notes are shown.
  const [z] = view([
    row({ source: "claude_code_changelog", bodyMd: shared + "\n- Yanked: upgrade to 2.1.1" }),
    row({ source: "github_releases_claude_code", bodyMd: "## What's changed\n\n" + shared + "\n\n**Full Changelog**: https://example.com/compare/a...b" }),
  ], 300);
  assert.deepEqual([z!.entries[0]!.lines.length, z!.entries[0]!.apart, z!.entries[0]!.more], [0, 1, true]);
  assert.match(html([z!]), /These notes are among the notes from [^<,]+, apart from 1 line\.<\/p>/);
  // Short notes that merely share a line are not the same notes.
  const [s] = view([row({ source: "claude_code_changelog", bodyMd: "- Bug fixes\n- Added a flag" }), row({ source: "github_releases_claude_code", bodyMd: "- Bug fixes\n- Removed a flag" })]);
  assert.deepEqual(s!.entries.map((e) => e.sameAs), [null, null]);
  // Notes that differ are both shown.
  const [d] = view([row({ source: "claude_code_changelog", bodyMd: "- Added a flag" }), row({ source: "github_releases_claude_code", bodyMd: "- Fixed a crash" })]);
  assert.deepEqual(d!.entries.map((e) => [e.lines, e.sameAs]), [[["Added a flag"], null], [["Fixed a crash"], null]]);
});

test("release ladder: the lines of a note as plain text, and whether the note goes on", () => {
  const text = (notes: string | null, cut = false) => { const { lines, more } = noteLines(notes, cut); return { lines, more }; };
  assert.deepEqual(noteLines(null), { lines: [], more: false, headings: [] });
  assert.deepEqual(noteLines("## Fixes\n\n- Fixed a **crash** in `parse()`.\n- See [the guide](https://example.com/guide \"Guide\").\r\n"),
    { lines: ["Fixes", "Fixed a crash in parse().", "See the guide."], more: false, headings: ["Fixes"] });
  // Code spans keep their text exactly; emphasis, escapes, quotes, links and rules do not show as Markdown.
  assert.deepEqual(text([
    "- Added `mcp__github__create_pull_request(repo:acme*)`, `list[i][j]` and `<details>` for snake_case_name and \\_literal\\_",
    "> **Note:** see [the *guide*][g], [`--flag`](https://example.com/f), **`--bold`** or <b>here</b> at <https://example.com/x>",
    "---", "| --- | :-: |", "[g]: https://example.com/guide", "2. __Bold__ and _soft_ (*both*).",
  ].join("\n")), { lines: [
    "Added mcp__github__create_pull_request(repo:acme*), list[i][j] and <details> for snake_case_name and _literal_",
    "Note: see the guide, --flag, --bold or here at https://example.com/x",
    "Bold and soft (both).",
  ], more: false });
  // Only the tags HTML defines are removed; a star or underscore that opens nothing is kept; common entities are read.
  assert.deepEqual(text("- Press <Enter> to accept a List<String>, <kbd>Tab</kbd> to skip\n- Globs like *.ts and *.js, snake_case and _private are kept\n- Tom &amp; Jerry&nbsp;&lt;3").lines,
    ["Press <Enter> to accept a List<String>, Tab to skip", "Globs like *.ts and *.js, snake_case and _private are kept", "Tom & Jerry <3"]);
  // Line endings of either kind. A comment left open in the middle of a line hides what follows, and that is said.
  assert.deepEqual(text("- one <!-- hidden -->shown\r\n- two <!-- never closed\r\n- three\r\n"), { lines: ["one shown", "two"], more: true });
  assert.deepEqual(text("- Fixed a crash <!-- internal: see ticket\n  in the tracker --> in the parser\n- next"), { lines: ["Fixed a crash", "in the parser", "next"], more: true });
  // "<!-->" is a whole comment; one inside a code span is text.
  assert.deepEqual(text("<!--> visible\n- next"), { lines: ["visible", "next"], more: false });
  assert.deepEqual(text("- Use `<!--` to start a comment\n- next"), { lines: ["Use <!-- to start a comment", "next"], more: false });
  assert.deepEqual(text("- See <img src=\"x.png\" alt=\"shot\"> here"), { lines: ["See here"], more: true });
  assert.deepEqual(text("- Demo <video src=\"x.mp4\" controls></video> here"), { lines: ["Demo here"], more: true });
  assert.deepEqual(text("<picture><source srcset=\"x.webp\"></picture>\n- After"), { lines: ["After"], more: true });
  // A comment that opens a line and closes on a later one is not shown; one that never closes hides the rest, and that is said.
  assert.deepEqual(text("- one\n<!--\nInternal: do not publish\n-->\n- two"), { lines: ["one", "two"], more: false });
  // What follows the end of the comment on its closing line is text again; a comment reopened there runs on.
  assert.deepEqual(text("- one\n  <!-- Internal:\ndo not publish --> tail\n- two"), { lines: ["one", "tail", "two"], more: false });
  assert.deepEqual(text("- one\n<!-- a\nb --> shown <!-- again\nhidden\n--> back\n- two"), { lines: ["one", "shown", "back", "two"], more: false });
  // In a quote or a list item too. Behind a tab, or too many spaces, the source's page shows it as code: here what
  // follows is hidden and the note says it holds more.
  assert.deepEqual(text("> <!--\n> internal\n> -->\n- after"), { lines: ["after"], more: false });
  assert.deepEqual(text("- <!--\n  internal\n  -->\n- after"), { lines: ["after"], more: false });
  assert.deepEqual(text("\t<!-- x\n- hidden"), { lines: [], more: true });
  assert.deepEqual(text("    <!-- x\n- hidden"), { lines: [], more: true });
  assert.deepEqual(text("-     <!-- shown as code there\n- Visible item\n- see --> here"), { lines: ["here"], more: true });
  assert.deepEqual(text(">   <!--\n> internal\n> -->\n- after"), { lines: ["after"], more: false });
  assert.deepEqual(text("- one\n<!-- never closed\n- two"), { lines: ["one"], more: true });
  assert.deepEqual(text("- one\n```\n<!--\n```\n- two"), { lines: ["one", "two"], more: true });
  // What is left out is said: fenced code (closed or not, either marker), an image, lines past the last, a long line.
  assert.deepEqual(text("Before\n```sh\nrm -rf x\n```\nAfter"), { lines: ["Before", "After"], more: true });
  assert.deepEqual(text("Before\n~~~\ncode\n```\nstill code"), { lines: ["Before"], more: true });
  assert.deepEqual(noteLines("Use ``` to open a fence\n- After").lines.length, 2);
  assert.deepEqual(text("- See ![the shot](https://example.com/s.png) here"), { lines: ["See here"], more: true });
  assert.deepEqual(text(Array.from({ length: 40 }, (_, i) => `- change ${i}`).join("\n")).more, false);
  const many = noteLines(Array.from({ length: 41 }, (_, i) => `- change ${i}`).join("\n"));
  assert.deepEqual([many.lines.length, many.more], [40, true]);
  assert.deepEqual(text("- " + "a😀".repeat(200)), { lines: ["a😀".repeat(150) + "…"], more: true });
  assert.deepEqual(text("- " + "a😀".repeat(150)), { lines: ["a😀".repeat(150)], more: false });
  // A note the query cut: its last, partial line is not shown. One that was not cut keeps its last line.
  assert.deepEqual(text("- first change\n- second cha", true), { lines: ["first change"], more: true });
  assert.deepEqual(text("- first change\n- second change", false), { lines: ["first change", "second change"], more: false });
});

// A section of the Gemini CLI changelog as its file has it: wrapped at 80 columns, so that a bullet runs over several lines.
const WRAPPED = [
  "- **System MCP & IDE Security Isolation:** Skipped system MCP servers with",
  "  insecure command permissions and isolated IDE companion discovery",
  "  ([#30283](https://github.com/google-gemini/gemini-cli/pull/30283) by",
  "  @elberthc-byte,",
  "  [#30340](https://github.com/google-gemini/gemini-cli/pull/30340) by",
  "  @villahernandez-coder).",
  "- **Runtime:** Raised the bundled npm to",
  "  10.9.0 ([#30253](https://github.com/google-gemini/gemini-cli/pull/30253) by",
  "  @tadipavan, [#30258](https://github.com/google-gemini/gemini-cli/pull/30258)",
  "  by @tadipavan).",
  "- **Commands:**",
  "  - Added a `models` command and the `--list-models`",
  "    flag",
  "  - Removed `/corgi`",
];
const UNWRAPPED = [
  "System MCP & IDE Security Isolation: Skipped system MCP servers with insecure command permissions and isolated IDE companion discovery (#30283 by @elberthc-byte, #30340 by @villahernandez-coder).",
  "Runtime: Raised the bundled npm to 10.9.0 (#30253 by @tadipavan, #30258 by @tadipavan).",
  "Commands:",
  "Added a models command and the --list-models flag",
  "Removed /corgi",
];

test("release ladder: a bullet or paragraph that the source wrapped over several lines is one line", () => {
  const text = (notes: string, cut = false) => { const { lines, more } = noteLines(notes, cut); return { lines, more }; };
  assert.deepEqual(text(WRAPPED.join("\n")), { lines: UNWRAPPED, more: false });
  assert.deepEqual(text(WRAPPED.join("\r\n")), { lines: UNWRAPPED, more: false });
  // A code span, a link and bold text may run over the end of a line.
  assert.deepEqual(text("Set `--approval\n<mode>` as [the\nguide](https://example.com/g) **says\nit**.").lines, ["Set --approval <mode> as the guide says it."]);
  // What starts a line of its own: a blank line, a heading, a list marker, a quote mark, a fence, a rule, a table row, a comment.
  assert.deepEqual(noteLines("one\ntwo\n\nthree\n## Fixes\nfour\n1. five\n2) six\n+ seven\n> eight\n---\nnine\n***\nten\n| a | b |\neleven\n<!-- x -->\ntwelve\n```\ncode\n```\nthirteen"),
    { lines: ["one two", "three", "Fixes", "four", "five", "six", "seven", "eight", "nine", "ten", "| a | b |", "eleven", "twelve", "thirteen"], more: true, headings: ["Fixes"] });
  assert.deepEqual(text("Highlights\n===\nFaster\nstart").lines, ["Highlights", "Faster start"]);
  assert.deepEqual(text("<ul>\n<li>one\nmore</li>\n<li>two</li>\n</ul>").lines, ["one more", "two"]);
  // A link definition is left out alone: it does not take the text around it along.
  assert.deepEqual(text("[g]: https://example.com/g\nSee the\nguide\n\n[Note]:\nread this").lines, ["See the guide", "[Note]: read this"]);
  // The joined text is held to the length of a line, and the note then says that it goes on.
  const long = noteLines("- " + Array.from({ length: 10 }, () => "x".repeat(39)).join("\n  "));
  assert.deepEqual([long.lines.length, long.lines[0]!.length, long.lines[0]!.at(-1), long.more], [1, 301, "…", true]);
  // Where the query cut a note, a bullet that goes on in the line that is not shown is not shown in part.
  assert.deepEqual(text("- first\n  change\n- second change\n  only wh", true), { lines: ["first change"], more: true });
  assert.deepEqual(text("- first\n  change\n- second\n  change\n- thi", true), { lines: ["first change", "second change"], more: true });
  // The same notes, wrapped by one source and not by the other, are the same notes: shown once, and all of them.
  const [g] = view([
    row({ source: "claude_code_changelog", bodyMd: WRAPPED.join("\n") }),
    row({ source: "github_releases_claude_code", bodyMd: "## What's changed\n\n" + UNWRAPPED.map((line) => "- " + line).join("\n") }),
  ]);
  assert.deepEqual(g!.entries.map((e) => [e.lines.length, e.sameAs, e.apart, e.more, e.sameHidden]), [[0, "github_releases_claude_code", 0, false, false], [6, null, 0, false, false]]);
});

test("release ladder: a code block ends at its closing fence, and a code span at the start of a line opens none", () => {
  const text = (notes: string) => { const { lines, more } = noteLines(notes); return { lines, more }; };
  const F = "```";
  // The closing fence may stand up to three spaces past the text of its list item or quote.
  assert.deepEqual(text(`- Run:\n  ${F}sh\n  npm i\n    ${F}\n- After`), { lines: ["Run:", "After"], more: true });
  assert.deepEqual(text(`1. ${F}\n   npm i\n     ${F}\n2. After`), { lines: ["After"], more: true });
  assert.deepEqual(text(`> ${F}\n> npm i\n>    ${F}\n\nAfter`), { lines: ["After"], more: true });
  // Four spaces past it, a fence is a line of the code: at the top level, there after a bullet, in a list item, behind its marker, in a quote.
  assert.deepEqual(text(`${F}md\n- Run:\n\n    ${F}\n    npm i\n    ${F}\n${F}\n\n- After\n- Last`), { lines: ["After", "Last"], more: true });
  assert.deepEqual(text(`- Before\n\n${F}md\n- Run:\n\n    ${F}\n    npm i\n    ${F}\n${F}\n\n- After`), { lines: ["Before", "After"], more: true });
  assert.deepEqual(text(`- Run:\n  ${F}md\n  * a\n      ${F}\n      npm i\n      ${F}\n  ${F}\n- After`), { lines: ["Run:", "After"], more: true });
  assert.deepEqual(text(`- ${F}md\n  - Run:\n\n      ${F}\n      npm i\n      ${F}\n  ${F}\n- After`), { lines: ["After"], more: true });
  assert.deepEqual(text(`> ${F}md\n> - Run:\n>\n>     ${F}\n>     npm i\n>     ${F}\n> ${F}\n>\n> - After`), { lines: ["After"], more: true });
  // So does the opening fence of a nested item, whose text starts that far in.
  assert.deepEqual(text(`- Setup\n  - Run:\n    ${F}sh\n    npm i\n    ${F}\n  - After`), { lines: ["Setup", "Run:", "After"], more: true });
  // It has the same mark, is at least as long, and stands alone on its line.
  assert.deepEqual(text(`${F}${"`"}md\n${F}\ninside\n${F}\n${F}${"`"}\nAfter`), { lines: ["After"], more: true });
  assert.deepEqual(text(`~~~\n${F}\ninside\n~~~~\nAfter`), { lines: ["After"], more: true });
  assert.deepEqual(text(`${F}\n${F}js\n> ${F}\ninside\n${F}\nAfter`), { lines: ["After"], more: true });
  // A line that starts with a code span is text.
  assert.deepEqual(text(`${F}npm i${F} installs it\n- ${F}npm test${F} runs the tests\n- After`), { lines: ["npm i installs it", "npm test runs the tests", "After"], more: false });
});

test("release ladder: a version comes from the title, then the external id, and is never long", () => {
  const v = (title: string, externalId = "none") => extractVersion({ title, externalId });
  assert.equal(v("v2.1.353"), "2.1.353");
  assert.equal(v("Release 0.148.0-alpha.11 of the CLI"), "0.148.0-alpha.11");
  assert.equal(v("Nightly", "google-gemini/gemini-cli:v0.25.0-nightly.20261218.abc123"), "0.25.0-nightly.20261218.abc123");
  assert.equal(v("x".repeat(5_000) + " v1.2.34"), "1.2.34");                        // wherever it stands in a long title
  assert.equal(v("no version here"), null);
  assert.equal(v("Nightly", "repo:v1.2.3-" + "a".repeat(32_000)), null);          // too long to be a version: no group, not a shorter one
  assert.equal(v("9".repeat(100_000)), null);
  assert.equal(v("1234567890.1.2"), null);
  assert.equal(v("0.1.2504301751"), null);                                         // a number too long is not cut to a shorter one
  assert.equal(v("0.1.250430175-beta.1"), "0.1.250430175-beta.1");
  assert.deepEqual([v("1.0.0-rc-"), v("1.0.0--"), v("1.0.0- fixes"), v("1.0.0-rc.")], ["1.0.0-rc-", "1.0.0--", "1.0.0", "1.0.0-rc"]);
});

test("release ladder: test builds of one version stand in their order, the longer name above the one it begins with", () => {
  const order = ["1.0.0", "1.0.0-rc.10", "1.0.0-rc.2", "1.0.0-rc", "1.0.0-beta.1.1", "1.0.0-beta.1", "1.0.0-beta", "1.0.0-2", "0.9.9"];
  assert.deepEqual(groupByVersion([...order].sort().map((version) => row({ title: `v${version}` }))).map((group) => group.version), order);
});

test("release ladder: stored text is never markup, a link is a plain web address, and hostile notes are read quickly", () => {
  const [g] = view([
    row({ bodyMd: 'x <script>alert(1)</script> <img src=x onerror="y"> "quoted" & more\n[click](javascript:alert(1))', url: "javascript:alert(1)" }),
    row({ source: "github_releases_claude_code", bodyMd: "- fine", url: "https://example.com/a b" }),
  ]);
  const markup = html([g!]);
  assert.ok(!markup.includes("<script") && !markup.includes("<img") && !markup.includes("javascript:") && !markup.includes("<a "));
  assert.match(markup, /data-release-ladder="claude" data-release-entries="2"/);
  assert.equal(markup.match(/data-release-entry="/g)!.length, 2);

  const hostile = ["\n", "-\n", "[", "[a](", "![", "<a", "<a ", "<!--", "`", "*", "*a", "_", "_a", "**a", "[a][", "\\", "> ", "9", "&amp", "a\n", "[a\n", "= ", "```\n"]
    .flatMap((unit) => [unit.repeat(Math.ceil(RELEASE_NOTE_CHARS / unit.length)), unit.repeat(Math.ceil(RELEASE_NOTE_CHARS / unit.length)) + "\r", unit.repeat(Math.ceil(RELEASE_NOTE_CHARS / unit.length)) + String.fromCharCode(0x2028) + "x"]);
  const started = performance.now();
  for (let i = 0; i < 3; i++) for (const notes of hostile) noteLines(notes);
  extractVersion({ title: "1.".repeat(50_000), externalId: "9".repeat(100_000) });
  const took = performance.now() - started;
  assert.ok(took < 2_000, `${3 * hostile.length} hostile notes took ${Math.round(took)} ms`);      // a page reads at most 150; measured at tens of milliseconds
});

test("release ladder: an entry with lines of its own points only to notes that were read to their end", () => {
  // The changelog later dropped a line that the GitHub notes keep, and both run past the 40 lines that are read. The
  // changelog's 40th line is the GitHub notes' 41st: it is in them, unread. "Apart from" must not name it.
  const L = Array.from({ length: 45 }, (_, n) => `- change number ${n} of this version`);
  const rows = () => [
    row({ source: "claude_code_changelog", bodyMd: L.join("\n") }),
    row({ source: "github_releases_claude_code", bodyMd: "## What's changed\n\n" + [L[0], "- A change the changelog later dropped", ...L.slice(1)].join("\n") }),
  ];
  for (const budget of [undefined, 3_000, 0]) {
    const [g] = view(rows(), budget);
    assert.equal(g!.entries.some((e) => e.sameAs !== null && e.apart > 0), false, `budget ${budget}`);
    assert.doesNotMatch(html([g!]), /apart from/, `budget ${budget}`);
  }
  // Read to its end, the other entry can be pointed to with lines apart, as before.
  const short = L.slice(0, 12);
  const [whole] = view([
    row({ source: "claude_code_changelog", bodyMd: [...short, "- Only in the changelog"].join("\n") }),
    row({ source: "github_releases_claude_code", bodyMd: "## What's changed\n\n" + [...short, "- Only on GitHub", "- Also only on GitHub"].join("\n") }),
  ]);
  const folded = whole!.entries.find((e) => e.sameAs !== null);
  assert.deepEqual([folded?.source, folded?.sameAs, folded?.lines, folded?.sameHidden], ["claude_code_changelog", "github_releases_claude_code", ["Only in the changelog"], false]);
  assert.match(html([whole!]), /These notes are shown under [^<,]+, apart from:<\/p>/);
});

test("release ladder: comments in every short form, many unclosed openers, and a fence inside a quote or a list", () => {
  assert.deepEqual(noteLines("- Fixed a crash <!---> on start\n- Faster <!--> start", false), { lines: ["Fixed a crash on start", "Faster start"], headings: [], more: false });
  // Fifteen hundred unclosed openers on one line: read once, not once for each.
  const started = performance.now();
  const many = noteLines("- Added a flag " + "<!--".repeat(1_499), false);
  assert.ok(performance.now() - started < 500, "a line of unclosed comment openers is read quickly");
  assert.deepEqual([many.lines, many.more], [["Added a flag"], true]);
  // A fence in a quote or a list item is a fence: what it holds is code, and a comment opener inside it opens nothing.
  for (const prefix of ["> ", "- ", "1. "]) {
    const notes = noteLines(["- Added comment support", prefix + "```md", prefix + "<!--", prefix + "```", "- Fixed a crash", "- Faster start <!-- perf -->"].join("\n"), false);
    assert.deepEqual([notes.lines, notes.more], [["Added comment support", "Fixed a crash", "Faster start"], true], JSON.stringify(prefix));
  }
});

test("release ladder: every text is charged the byte a leading dollar sign costs in the inline copy", () => {
  assert.equal(pageCost(""), 1);
  assert.equal(pageCost("$x"), pageCost("x$"));
});
