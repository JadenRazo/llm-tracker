import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { buildActivity, activityKey, type ActivityRow } from "@/lib/activity";
import { JobBoard } from "@/components/board/job-board";
import { Input, Select, Slider } from "@/components/ui/controls";
import { groupByVersion } from "@/lib/release-ladder";
import { recordedRelease, withReleaseDates } from "@/lib/release-dates";
import { isPrerelease } from "@/lib/version";

const css = (file: string) => readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

test("no browser puts an old choice back into a control after a reload, while the page shows the first one", () => {
  const html = [createElement(Slider, { share: .5, value: 1, readOnly: true }), createElement(Select, { value: "a", onChange() {} }), createElement(Input, { type: "checkbox", checked: false, readOnly: true })].map((one) => renderToStaticMarkup(one)).join("");
  assert.equal(html.match(/autoComplete="off"/gi)?.length, 3);
  // A control outside this file would not pass on what a visitor did before the scripts arrived.
  for (const file of ["model-table", "home/activity-feed", "home/command-grid", "benchmarks/model-picker", "lineup/model-comparison", "season/season-time", "board/job-board"])
    assert.doesNotMatch(readFileSync(`src/components/${file}.tsx`, "utf8"), /<(?:input|select)\b/, file);
});

test("every line of the price board has a name, a value in words and its explanation", () => {
  const html = renderToStaticMarkup(createElement(JobBoard, { names: { claude: "C", openai: "O", gemini: "G" }, rows: [{ id: "m", name: "M", provider: "openai", rates: { input: 2, output: 10 }, limits: { context: null, maxInput: null, maxOutput: null, shared: false }, missing: "" }] }));
  const lines = html.match(/<input type="range"[^>]*>/g)!;
  assert.equal(lines.length, 3);
  for (const line of lines) { assert.match(line, /aria-label="It \w+"/); assert.match(line, /aria-valuetext="[\d,]+ words"/); assert.ok(html.includes(`id="${line.match(/aria-describedby="([^"]+)"/)![1]}"`)); }
});

test("with larger text in the browser the links and the menu button change places at one width", () => {
  const sheet = css("src/app/globals.css"), [, width] = sheet.match(/@media \(min-width: ([^)]+)\) \{\s*\.header-inner > \.icon-button \{\s*display: none;/)!;
  assert.equal(width, "64rem", "the same unit and width as lg: in header.tsx");
  assert.match(readFileSync("src/components/header.tsx", "utf8"), /className="hidden items-center gap-7 lg:flex"/);
});

test("two fingers zoom the drawing and one finger still scrolls the page", () => {
  assert.match(css("src/components/season/season.css"), /\.season-plot \{[^}]*touch-action: pan-y pinch-zoom;/);
});

const row = (values: Partial<ActivityRow>): ActivityRow => ({ id: 1, provider: "claude", source: "claude_code_changelog", type: "release", externalId: "1.0.1", title: "v1.0.1", url: null, bodyMd: null, publishedAt: null, detectedAt: new Date("2026-04-24T18:00:00Z"), ...values } as ActivityRow);

test("an old version has the day npm states, a source's own day comes first, and an unknown one stays undated", () => {
  assert.ok(recordedRelease("claude", "1.0.1")!.toISOString().startsWith("2025-"));
  for (const [provider, version] of [["claude", "99.0.0"], ["claude", "constructor"], ["claude", null], ["openai", "1.0.1"]] as const) assert.equal(recordedRelease(provider, version), null);
  const own = new Date("2025-01-01T00:00:00Z"), [recorded, stated, unknown] = withReleaseDates([row({}), row({ publishedAt: own }), row({ externalId: "99.0.0", title: "v99.0.0" })]);
  assert.equal(recorded.publishedAt!.getUTCFullYear(), 2025);
  assert.equal(stated.publishedAt, own);
  assert.equal(unknown.publishedAt, null);
});

test("the day we first saw a version is never shown as its release", () => {
  const seen = new Date("2026-12-26T19:33:43Z"), day = new Date("2026-12-20T00:00:00Z");
  const release = (values: object) => ({ id: 1, source: "claude_code_changelog", title: "v2.0.0", url: null, externalId: "2.0.0", bodyMd: null, bodyCut: false, publishedAt: null, detectedAt: seen, ...values });
  assert.equal(groupByVersion([release({})])[0].date, null);
  assert.equal(groupByVersion([release({}), release({ id: 2, source: "npm_claude_code", publishedAt: day })])[0].date, day);
  assert.deepEqual(["2.0.0", "0.181.0-alpha.23", "0.68.0-preview.1"].map(isPrerelease), [false, true, true]);
});

test("the sources of one release share a key, so a page of the changelog never cuts through it", () => {
  const rows = [row({ id: 1 }), row({ id: 2, source: "npm_claude_code" }), row({ id: 3, source: "anthropic_news", title: "News", externalId: "news" })];
  assert.equal(activityKey(rows[0]), activityKey(rows[1]));
  assert.deepEqual(new Set(buildActivity(rows).map((item) => item.id)), new Set(rows.map(activityKey)));
});
