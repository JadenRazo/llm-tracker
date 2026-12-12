import assert from "node:assert/strict";
import { test } from "node:test";
import type { Event } from "@/lib/db/schema";
import type { LineupEntry, ProviderLineup } from "@/lib/lineup/read";
import type { Provider } from "@/lib/providers";
import { containsName, extractLatestModel } from "@/lib/whats-new";

// Invented names throughout: the announcement must come from the lineup, for any family.
const at = (day: string) => new Date(`${day}T12:00:00Z`);
const news = (id: number, title: string, day: string, provider: Provider = "claude"): Event => ({
  id, provider, source: "example_news", type: "news", externalId: String(id), title, url: `https://example.com/news/${id}`, bodyMd: "Body sentence. More.",
  detectedAt: at(day), publishedAt: at(day), contentHash: null,
});
const entry = (id: string, name: string, position: number, flagship = false): LineupEntry => ({
  model: { id, name, tagline: null, url: `https://example.com/models/${id}`, position, lifecycle: "ga", modelClass: "chat", releasedOn: null, evidence: [] },
  profile: null, flagship,
});
const lineup = (entries: LineupEntry[], provider: Provider = "claude"): ProviderLineup => ({ provider, entries, discoveredAt: "2026-12-12T00:00:00Z", error: null });
const LINEUP = lineup([entry("lab-quill-9", "Lab Quill 9", 0, true), entry("lab-quill-9-mini", "Lab Quill 9 Mini", 1), entry("lab-ember-2", "Lab Ember 2", 2)]);

test("a model announcement names a model of the provider's current lineup, whatever its family", () => {
  const found = extractLatestModel([news(1, "Introducing Lab Ember 2", "2026-12-01"), news(2, "A policy update", "2026-12-05")], LINEUP);
  assert.deepEqual(found && { ...found, publishedAt: found.publishedAt.toISOString() }, { modelId: "lab-ember-2", name: "Lab Ember 2", title: "Introducing Lab Ember 2", publishedAt: at("2026-12-01").toISOString(), summary: "Body sentence.", url: "https://example.com/news/1" });
});

test("the flagship is preferred, then the newest row; the longest name wins", () => {
  const rows = [news(1, "Meet lab quill 9", "2026-11-01"), news(2, "Introducing Lab Quill 9 Mini", "2026-12-01"), news(3, "Lab Ember 2 is here", "2026-12-02"), news(4, "Lab Quill 9: a month in", "2026-11-20")];
  assert.equal(extractLatestModel(rows, LINEUP)?.title, "Lab Quill 9: a month in"); // flagship, newest of its rows, case-insensitive
  assert.equal(extractLatestModel(rows.slice(1, 3), LINEUP)?.modelId, "lab-ember-2"); // no flagship row: the newest
  assert.equal(extractLatestModel([rows[1]], LINEUP)?.modelId, "lab-quill-9-mini"); // not read as the shorter flagship name
});

test("no lineup, another provider's rows or a name that is not a whole name give no announcement", () => {
  assert.equal(extractLatestModel([news(1, "Introducing Lab Quill 9", "2026-12-01")], null), null);
  assert.equal(extractLatestModel([news(1, "Introducing Lab Quill 9", "2026-12-01")], lineup([])), null);
  assert.equal(extractLatestModel([news(1, "Introducing Lab Quill 9", "2026-12-01", "openai")], LINEUP), null);
  assert.equal(extractLatestModel([news(1, "Introducing Lab Quill 9.5", "2026-12-01"), news(2, "Lab Quill 95 preview", "2026-12-02")], LINEUP), null);
  assert.equal(containsName("Introducing Lab Quill 9, today", "lab quill 9"), true);
  assert.equal(containsName("SuperLab Quill 9", "Lab Quill 9"), false);
});
