import assert from "node:assert/strict";
import { test } from "node:test";
import { isUnknownPath } from "@/middleware";

test("new routes pass middleware while unknown profiles and nested comparison paths hard-404", () => {
  for (const path of ["/", "/compare", "/history", "/models", "/models/claude-fable-5-2", "/models/gpt-6.3-astra", "/models/gemini-4-carbon"]) assert.equal(isUnknownPath(path), false, path);
  // A well-formed ID reaches the app, which decides from the database whether it exists.
  assert.equal(isUnknownPath("/models/unknown"), false);
  for (const path of ["/models/Not_A-Model!", "/models/gpt-6-astra/nope", "/compare/nope", "/history/nope"]) assert.equal(isUnknownPath(path), true, path);
});


test("not-found guard preserves real metadata and feed routes, including dots", () => {
  for (const path of ["/icon.svg", "/opengraph-image", "/robots.txt", "/sitemap.xml", "/rss.xml", "/claude/rss.xml", "/openai/rss.xml", "/gemini/rss.xml", "/not-found-page"]) assert.equal(isUnknownPath(path), false, path);
  for (const path of ["/missing.fixture", "/unknown-operational-fixture", "/claude/nonexistent"]) assert.equal(isUnknownPath(path), true, path);
});


test("unknown article slugs and extra segments avoid nonexistent SSG fallback", () => {
  const routes = new Set(["/claude/guides/fixture", "/openai/tips/fixture"]);
  for (const path of routes) assert.equal(isUnknownPath(path, routes), false);
  for (const path of ["/claude/guides/missing", "/gemini/guides/fixture", "/claude/models/extra", "/claude/tips/fixture/extra"]) assert.equal(isUnknownPath(path, routes), true, path);
});
