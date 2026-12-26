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
  assert.deepEqual(parseChangelog("# Release notes\n\n### 18 Dec 2026\n\nText"), []);
});
