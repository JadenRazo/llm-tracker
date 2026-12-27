// What a news source reads again, and what it changes in rows it stored before. No network, no database.
import assert from "node:assert/strict";
import { test } from "node:test";
import { sha256Hex } from "@/lib/poller/conditional-fetch";
import { runClaudeCodeChangelog } from "@/lib/sources/claude/claude_code_changelog";
import { runGeminiCliChangelog } from "@/lib/sources/gemini/gemini_cli_changelog";
import { runGeminiNews } from "@/lib/sources/gemini/gemini_news";
import { runOpenaiNews } from "@/lib/sources/openai/openai_news";
import { resetDatabase, state } from "./fixtures/catalog-database";

/** A server that answers 304 to its own validators, as Google's and OpenAI's do. */
function serve(body: string, validators: { etag?: string; "last-modified"?: string }) {
  const requests: Headers[] = [];
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers), known = validators.etag ? headers.get("if-none-match") === validators.etag : !!validators["last-modified"] && headers.get("if-modified-since") === validators["last-modified"];
    requests.push(headers);
    return known ? new Response(null, { status: 304, headers: validators }) : new Response(body, { headers: validators });
  }) as typeof fetch;
  return requests;
}
const conditional = (headers: Headers) => headers.has("if-none-match") || headers.has("if-modified-since");
const stored = () => state.operations.filter((o) => o.kind === "insert").flatMap((o) => o.values as { externalId: string }[]).map((row) => row.externalId);
const changes = () => state.operations.filter((o) => o.kind === "update").map((o) => o.values as Record<string, unknown>);

const GEMINI = "# Release notes\n\n## May 7, 2026 {#05-07-2026}\n\n*   **Gemini Ember**: Released.\n";
const FEED = "<rss><channel><item><title>News</title><link>https://openai.com/index/news</link><guid>news</guid></item></channel></rss>";

for (const [name, run, page, id] of [["gemini_news", runGeminiNews, GEMINI, "2026-05-07"], ["openai_news", runOpenaiNews, FEED, "news"]] as const) {
  test(`${name}: a page whose entries were not stored is read again, whole, until they are`, async () => {
    const requests = serve(page, { etag: '"v1"', "last-modified": "Fri, 25 Dec 2026 10:00:00 GMT" });
    resetDatabase();
    state.writeFailure = true;
    await assert.rejects(run(), /fixture write failure/);
    await assert.rejects(run(), /fixture write failure/);
    state.writeFailure = false;
    assert.equal((await run()).status, "ok");
    assert.deepEqual(stored(), [id]);
    assert.deepEqual(requests.map(conditional), [false, false, false]);
  });
}

test("changed notes of a release leave the day it was first seen, which is the day of one that nobody dated", async () => {
  for (const [run, page] of [[runClaudeCodeChangelog, "# Changelog\n\n## 4.2.1\n\n- Edited notes\n"], [runGeminiCliChangelog, "# Changelog\n\n## Announcements: v4.2.1\n\n- Edited notes\n"]] as const) {
    serve(page, {});
    // The first read asks for stored validators, the second for the stored rows.
    resetDatabase([[], [{ id: 7, externalId: "4.2.1", contentHash: "of the notes before" }]]);
    assert.equal((await run()).updated, 1);
    assert.deepEqual(changes(), [{ bodyMd: "- Edited notes", contentHash: sha256Hex("- Edited notes") }]);
  }
});

test("gemini_news: only validators this reader stored are used; those of the version before it are not", async () => {
  for (const validators of [{ etag: '"v1"', "last-modified": "Fri, 25 Dec 2026 10:00:00 GMT" }, { "last-modified": "Fri, 25 Dec 2026 10:00:00 GMT" }]) {
    const requests = serve(GEMINI, validators);
    resetDatabase([[{ etag: validators.etag ?? null, lastModified: validators["last-modified"] }]]);
    const first = await runGeminiNews();
    assert.deepEqual([first.status, stored(), conditional(requests[0]!)], ["ok", ["2026-05-07"], false]);

    // The run was recorded: the next one asks only whether the page changed, and goes on doing so.
    let recorded = first;
    for (let i = 0; i < 2; i++) {
      resetDatabase([[{ etag: recorded.etag ?? null, lastModified: recorded.lastModified ?? null }]]);
      recorded = await runGeminiNews();
      assert.equal(recorded.status, "unchanged");
      assert.deepEqual(state.operations, []);
    }
    assert.equal(requests.at(-1)!.get("if-none-match"), validators.etag ?? null);
  }
});

test("gemini_news: an entry stored before follows the page's day, title and address, and keeps a day that is right", async () => {
  const body = "*   **Gemini Ember**: Released.", url = "https://aistudio.google.com/docs/changelog#05-07-2026", day = new Date("2026-05-07T00:00:00Z");
  const run = async (prior: object) => {
    serve(GEMINI, {});
    resetDatabase([[], [{ id: 7, externalId: "2026-05-07", contentHash: sha256Hex(body), title: "Gemini Ember", url, publishedAt: day, ...prior }]]);
    const { updated, skipped } = await runGeminiNews();
    assert.deepEqual([stored(), updated + skipped], [[], 1]);
    return changes()[0];
  };
  assert.equal(await run({}), undefined);
  // The hour is not on the page: a day that is right stays as it was stored.
  assert.equal(await run({ publishedAt: new Date("2026-05-07T09:30:00Z") }), undefined);

  for (const prior of [{ publishedAt: null }, { publishedAt: new Date("2026-05-08T00:00:00Z") }]) assert.deepEqual((await run(prior))?.publishedAt, day);
  const renamed = await run({ title: "Gemini API — May 7, 2026", url: "https://ai.google.dev/gemini-api/docs/changelog", publishedAt: null });
  assert.deepEqual([renamed?.title, renamed?.url, renamed?.publishedAt], ["Gemini Ember", url, day]);
  // Nothing new was detected: the text is the one stored before.
  assert.ok(!("detectedAt" in renamed!));

  const own = new Date("2026-05-07T09:30:00Z"), changed = await run({ contentHash: "other", publishedAt: own });
  assert.deepEqual([changed?.bodyMd, changed?.publishedAt], [body, own]);
  assert.ok(changed?.detectedAt instanceof Date);
});
