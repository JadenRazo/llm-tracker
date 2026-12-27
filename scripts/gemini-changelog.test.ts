import assert from "node:assert/strict";
import { test } from "node:test";
import { parseChangelog } from "@/lib/sources/gemini/changelog-sections";

// Invented models; the forms are the ones Google has used.
const NOW = `# Release notes

## December 18, 2026 {#12-18-2026}

*   **Gemini Quill (\`gemini-quill\`) generally available (GA)**: Released
    [Gemini Quill](/docs/models/gemini-quill). See [the blog](https://example.com/quill).

*   **Tool retrieval (Preview)**: Agents find their tools, **and not only names**.

## December 16, 2026 {#12-16-2026}

*   **Upcoming pricing changes (effective
    January 12, 2027)**: Cache writes change.

## December 14, 2026 {#12-14-2026}

## December 13 2023 {#12-13-23}

**Model updates:**

*   gemini-quill-0: New text model.
`;

test("a date heading with an anchor starts a section, also without its comma", () => {
  assert.deepEqual(parseChangelog(NOW).map((s) => [s.id, s.publishedAt.toISOString(), s.url]), [
    ["2026-12-18", "2026-12-18T00:00:00.000Z", "https://aistudio.google.com/docs/changelog#12-18-2026"],
    ["2026-12-16", "2026-12-16T00:00:00.000Z", "https://aistudio.google.com/docs/changelog#12-16-2026"],
    ["2023-12-13", "2023-12-13T00:00:00.000Z", "https://aistudio.google.com/docs/changelog#12-13-23"],
  ]);
});

test("the old heading without an anchor still works and keeps its id", () => {
  const [only] = parseChangelog("## May 7, 2026\n\n- **Gemini Ember**: Released.\n");
  assert.deepEqual([only?.id, only?.title, only?.url], ["2026-05-07", "Gemini Ember", "https://aistudio.google.com/docs/changelog"]);
});

test("the title says what the day brought, and the date only when nothing has a name", () => {
  assert.deepEqual(parseChangelog(NOW).map((s) => s.title), [
    "Gemini Quill generally available and 1 more",
    "Upcoming pricing changes (effective January 12, 2027)",
    "Gemini API changes, December 13 2023",
  ]);
});

test("links to Google's own pages carry the address, others stay as they are", () => {
  const body = parseChangelog(NOW)[0]!.body;
  assert.ok(body.includes("[Gemini Quill](https://aistudio.google.com/docs/models/gemini-quill)"));
  assert.ok(body.includes("[the blog](https://example.com/quill)"));
});

test("a page without date headings gives nothing, which the source reports as a failure", () => {
  assert.deepEqual(parseChangelog("> ## AI Agent Context\n\n# Release notes\n\nText"), []);
});

const page = (heading: string) => `# Release notes\n\n${heading}\n\n- First\n\n## March 1, 2026\n\n- Second\n\n${heading}\n\n- Third\n`;

test("a heading that cannot be read refuses the page, so that no day takes the news of another", () => {
  for (const heading of ["## 2026-02-28", "## Feb 28, 2026", "## February 28th, 2026", "## February 28, 2026 (updated)", "## February 28", "## Earlier", "##2026-02-28",
    "### February 28, 2026", "### 28 Feb 2026 {#02-28-2026}", "#### Sat, 2026-02-28", "<h2 id=\"02-28-2026\">February 28, 2026</h2>", "<h3>Feb 28, 2026</h3>",
    "### 2026-02-28 — Changes", "### 12/16/26 — Changes", "#### 2026/2/28", "<h3>2/28/2026</h3>", "### February 28: changes", "#### **28 Feb 2026** (late)", "###### Sat, February 28th and before", "<h3>Feb 28, 2026, part two</h3>"])
    assert.throws(() => parseChangelog(page(heading)), (error: Error) => error.message.includes("cannot read the heading") && error.message.includes(heading), heading);
  // After the first day, a heading of the page's own level ends that day's news.
  assert.throws(() => parseChangelog("## March 1, 2026\n\n- Second\n\n# Older releases\n\n- Third\n"), /cannot read the heading "# Older releases"/);
  // An underlined line is a heading as well.
  for (const line of ["-", "-----------------", "=================", "  ---  "]) for (const text of ["February 28, 2026", "2026-02-28: changes", "Older releases"])
    assert.throws(() => parseChangelog(`## March 1, 2026\n\n- First\n\n${text}\n${line}\n\n- Second\n`), new RegExp(`cannot read the heading "${text}"`), text + line);
  assert.throws(() => parseChangelog("February 28, 2026\n---\n\n- First\n\n## February 1, 2026\n\n- Second\n"), /cannot read the heading "February 28, 2026"/);
});

test("a day that does not exist is refused, not moved to another", () => {
  for (const day of ["February 29, 2026", "February 30, 2024", "April 31, 2026", "March 0, 2026", "May 99, 2026"]) assert.throws(() => parseChangelog(page(`## ${day}`)), new RegExp(`cannot read the heading "## ${day}"`), day);
  assert.equal(parseChangelog("---\ntitle: Release notes\n---\n\nRelease notes\n=============\n\n## May 7, 2026\n\n- One\n").length, 1);
  assert.equal(parseChangelog("## February 29, 2024\n\n- Leap\n")[0]?.id, "2024-02-29");
});

test("headings within a day, and comments in its code, stay in its text", () => {
  const body = ["### Shutdown on January 12, 2027", "- One\n---", "---", "#### Version 2.0", "### 2.0 Flash", "### 2026 prices", "### January 2027 shutdowns", "### 24/7 support", "```sh\n# install\nnpm i\n```", "    # indented code\n    ## April 5, 2026", "#### Decision",
    "```md\n### 2026-02-28\nFebruary 28, 2026\n---\n~~~\n- ```\n```", "*   ```python\n    # Setup\n    ```", "1. > ~~~\n   > ## Earlier\n   > ~~~", "    ~~~~\n    ~~~\n## Earlier\n    ~~~~~"].join("\n\n");
  assert.deepEqual(parseChangelog(`## March 1, 2026\n\n${body}\n\n## February 28, 2026\n\n- Two\n`).map((s) => [s.id, s.body]), [["2026-03-01", body], ["2026-02-28", "- Two"]]);
  // A line that is one piece of code opens no block.
  assert.throws(() => parseChangelog("## March 1, 2026\n\n```npm i``` installs it.\n\n## Earlier\n\n- Two\n"), /cannot read the heading "## Earlier"/);
  // A day of the page within a block of code means that the end of the code was missed, here twice: the next day would go under the last one.
  for (const [open, close] of [["```", "```js"], ["~~~~", "~~~"], ["````", "```"], ["```sh", "x ```"]]) assert.throws(() => parseChangelog(`## March 1, 2026\n\n${open}\nnpm i\n${close}\n\n## February 28, 2026\n\n- Two\n\n${open}\nnpm i\n${close}\n`), /cannot tell from code the heading "## February 28, 2026"/, open + close);
  // A block of code that is never closed would swallow the days behind it.
  assert.throws(() => parseChangelog("## March 1, 2026\n\n```sh\nnpm i\n\n## February 28, 2026\n\n- Two\n"), /cannot tell from code the heading/);
  assert.throws(() => parseChangelog("## March 1, 2026\n\n```sh\nnpm i\n\n- Two\n"), /cannot find the end of the code "```sh"/);
});

test("code in the points of two days leaves each day its own news", () => {
  const code = "*   ```python\n    print(1)\n    ```", days = ["December 18", "December 16", "December 15"].map((day) => `## ${day}, 2026\n\n- ${day}\n\n${code}`).join("\n\n");
  assert.deepEqual(parseChangelog(days).map((s) => [s.id, s.body.split("\n")[0]]), [["2026-12-18", "- December 18"], ["2026-12-16", "- December 16"], ["2026-12-15", "- December 15"]]);
});

test("a day that is on the page twice is one entry with all of its news", () => {
  const [day, ...rest] = parseChangelog("## March 1, 2026 {#a}\n\n- **One**: x\n\n## February 28, 2026\n\n- Two\n\n## March 1, 2026 {#b}\n\n- **Three**: y\n");
  assert.deepEqual([day?.id, day?.title, day?.url.endsWith("#a"), day?.body], ["2026-03-01", "One and 1 more", true, "- **One**: x\n\n\n- **Three**: y"]);
  assert.deepEqual(rest.map((s) => s.id), ["2026-02-28"]);
});
