// Regression tests for the source alert planner and runner.
// Run: npm run test:alerts   (node --test scripts/source-alerts.test.mjs)
// Nothing here calls the network or the real gh CLI: the runner tests give it
// an empty PATH, so a gh call would fail instead of touching a repository.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { parseGhList, runDrill } from "./source-alerts.mjs";
import {
  BODY_KEY,
  DRILL_KEY,
  HEALTH_KEY,
  cleanText,
  markerFor,
  parseMarker,
  planActions,
  planDrillOpen,
  planDrillRecovery,
  thresholdMinutes,
  validateHealth,
} from "./source-alerts-plan.mjs";

const execFileAsync = promisify(execFile);
const here = dirname(fileURLToPath(import.meta.url));
const NOW = new Date("2026-12-12T12:00:00.000Z");
const load = (name) => JSON.parse(readFileSync(join(here, "fixtures", "alerts", name), "utf8"));
const plan = (health, extra = {}) => planActions({ health, now: NOW, ...extra });
const types = (p) => p.actions.map((a) => a.type);
const asIssues = (actions) => actions.filter((a) => a.type === "create").map((a, i) => ({ number: 100 + i, title: a.title, body: a.body }));
const minutesAgo = (m) => new Date(NOW.getTime() - m * 60000).toISOString();

test("a healthy body plans nothing", () => {
  const p = plan(load("healthy.json"));
  assert.deepEqual(p.actions, []);
  assert.equal(p.verdict.ok, true);
});

test("thresholds: larger of 60 minutes and two scheduled runs", () => {
  assert.equal(thresholdMinutes(1), 60);
  assert.equal(thresholdMinutes(2), 60);
  assert.equal(thresholdMinutes(3), 240);
  assert.equal(thresholdMinutes(null), 240);
});

test("fallback without sources.detail: only stale and neverRan alert, failing alone takes no action", () => {
  const failingOnly = load("old-three-failing.json");
  assert.equal(failingOnly.sources.detail, undefined);
  const existing = { number: 7, title: "Source failing: gemini_models", body: markerFor("gemini_models") + "\nfacts" };
  assert.deepEqual(plan(failingOnly).actions, [], "failing alone opens nothing");
  assert.deepEqual(plan(failingOnly, { issues: [existing] }).actions, [], "and leaves an open issue as it is");

  const body = { ...load("healthy.json"), sources: { total: 7, failing: ["openai_codex_npm"], stale: ["gemini_models"], neverRan: ["new_source"] } };
  const p = plan(body);
  assert.deepEqual(p.actions.map((a) => [a.type, a.source]), [["create", "gemini_models"], ["create", "new_source"]]);
  assert.match(p.actions[0].body, /Health reports: stale/);
  assert.match(p.actions[1].body, /Health reports: never ran/);
  assert.match(p.actions[0].body, /not reported by this version/);
  assert.equal(parseMarker(p.actions[0].body), "gemini_models");
});

test("new shape: a tier 3 source failing for 30 minutes does not alert, 5 hours does", () => {
  const young = plan(load("new-tier3-30min.json"));
  assert.deepEqual(young.actions, []);
  const old = plan(load("new-tier3-5h.json"));
  assert.deepEqual(types(old), ["create"]);
  const a = old.actions[0];
  assert.equal(a.title, "Source failing: frontier_claude");
  assert.match(a.body, /Alert threshold: 240 minutes \(tier 3\)/);
  assert.match(a.body, /Last good read: 2026-12-12T07:00:00\.000Z/);
  assert.match(a.body, /Latest run status: error/);
  assert.match(a.body, /Frontier profile \(claude\): status error, model `claude-fable-5-2`/);
  assert.match(a.body, /refresh failed: docs table changed/);
  assert.match(a.body, /Lineup \(claude\): status error, flagship `claude-fable-5-2`/);
  assert.match(a.body, /models overview table not found/);
  assert.match(a.body, /`claude-fable-5-2` contextWindow: value missing from the docs table/);
});

test("new shape: tier 1 and 2 use the 60 minute floor; no good read in 6 hours always alerts", () => {
  const body = (lastGoodAt, tier = 1) => ({
    ...load("healthy.json"),
    sources: {
      total: 1,
      failing: ["openai_codex_npm"],
      stale: [],
      neverRan: [],
      detail: [{ source: "openai_codex_npm", status: "error", lastRunAt: minutesAgo(1), lastGoodAt, tier }],
    },
  });
  assert.deepEqual(plan(body(minutesAgo(59))).actions, []);
  assert.deepEqual(plan(body(minutesAgo(59), 2)).actions, []);
  assert.deepEqual(types(plan(body(minutesAgo(61)))), ["create"]);
  assert.deepEqual(types(plan(body(minutesAgo(61), 2))), ["create"]);
  assert.deepEqual(types(plan(body(null))), ["create"]);
  assert.match(plan(body(null)).actions[0].body, /Last good read: none in the last 6 hours/);
  assert.deepEqual(types(plan(body("not a date"))), ["create"]);
});

test("a recovered source with an open issue gets one closing comment and is closed", () => {
  const issue = { number: 7, title: "Source failing: frontier_claude", body: markerFor("frontier_claude") + "\nold facts" };
  const p = plan(load("healthy.json"), { issues: [issue] });
  assert.equal(p.actions.length, 1);
  const [a] = p.actions;
  assert.equal(a.type, "close");
  assert.equal(a.number, 7);
  assert.match(a.comment, /Recovered: health reported `frontier_claude` as healthy at 2026-12-12T12:00:00\.000Z/);
});

test("a source that is listed but still under its threshold keeps its open issue untouched", () => {
  const issue = { number: 7, title: "Source failing: frontier_claude", body: markerFor("frontier_claude") + "\nold facts" };
  assert.deepEqual(plan(load("new-tier3-30min.json"), { issues: [issue] }).actions, []);
});

test("unchanged facts plan nothing, even when the check time and last run move", () => {
  const body = load("new-tier3-5h.json");
  const created = plan(body).actions;
  const issues = asIssues(created);
  const later = new Date(NOW.getTime() + 15 * 60000);
  assert.deepEqual(plan(body, { issues, now: later }).actions, []);
  const polled = structuredClone(body);
  polled.sources.detail.find((d) => d.source === "frontier_claude").lastRunAt = minutesAgo(-14);
  assert.deepEqual(plan(polled, { issues, now: later }).actions, []);
  // GitHub may hand the body back with CRLF line endings.
  const crlf = issues.map((i) => ({ ...i, body: i.body.replace(/\n/g, "\r\n") }));
  assert.deepEqual(plan(body, { issues: crlf, now: later }).actions, []);
});

test("changed error text edits the body once and posts no comment", () => {
  const body = load("new-tier3-5h.json");
  const issues = asIssues(plan(body).actions);
  const changed = structuredClone(body);
  changed.frontier.providers[0].error = "refresh failed: a different problem";
  const p = plan(changed, { issues: issues.map((i) => ({ ...i, number: 55 })) });
  assert.deepEqual(types(p), ["edit"]);
  assert.equal(p.actions[0].number, 55);
  assert.match(p.actions[0].body, /a different problem/);
  assert.ok(!p.actions.some((a) => a.type === "close" || a.comment));
});

test("unreachable health opens one health issue and leaves source issues alone", () => {
  const sourceIssue = { number: 7, title: "Source failing: frontier_claude", body: markerFor("frontier_claude") + "\nfacts" };
  for (const p of [
    planActions({ health: null, fetchError: "HTTP 503", issues: [sourceIssue], now: NOW }),
    planActions({ health: "<html>nope</html>", issues: [sourceIssue], now: NOW }),
    planActions({ health: load("db-down.json"), issues: [sourceIssue], now: NOW }),
  ]) {
    assert.equal(p.verdict.ok, false);
    assert.equal(p.actions.length, 1);
    assert.equal(p.actions[0].type, "create");
    assert.equal(p.actions[0].title, "Health endpoint unavailable");
    assert.equal(parseMarker(p.actions[0].body), HEALTH_KEY);
  }
  assert.match(planActions({ health: load("db-down.json"), now: NOW }).actions[0].body, /reports db as down instead of up/);
  assert.ok(!planActions({ health: load("db-down.json"), now: NOW }).actions[0].body.includes("no database handle"), "the body's own reason text is not copied");
});

test("an open health issue is kept while health stays bad and closed when it reads fine", () => {
  const first = planActions({ fetchError: "HTTP 503", now: NOW });
  const issues = [{ number: 9, title: "Health endpoint unavailable", body: first.actions[0].body }];
  const sourceIssue = { number: 7, title: "x", body: markerFor("frontier_claude") + "\nfacts" };
  const later = new Date(NOW.getTime() + 15 * 60000);
  assert.deepEqual(planActions({ fetchError: "HTTP 503", issues: [...issues, sourceIssue], now: later }).actions, []);
  const ok = planActions({ health: load("healthy.json"), issues: [...issues, sourceIssue], now: later });
  assert.deepEqual(ok.actions.map((a) => [a.type, a.number]), [["close", 7], ["close", 9]].sort((a, b) => a[1] - b[1]));
});

test("hostile body: keys, Markdown, mentions, the marker and length are neutralized", () => {
  const raw = load("hostile.json");
  const p = plan(raw);
  assert.deepEqual(p.actions.map((a) => a.source), ["frontier_claude", "ok_source"], "only valid keys are acted on");
  for (const a of p.actions) {
    assert.equal(a.type, "create");
    assert.match(a.title, /^Source failing: [a-z0-9_]+$/);
    assert.equal(a.body.split("<!--").length - 1, 1, "exactly one marker, the real one");
    assert.ok(a.body.startsWith(markerFor(a.source)));
    for (const bad of ["@", "<", ">", "|", "[click]", "(http://evil", "# heading"]) {
      assert.ok(!a.body.slice(markerFor(a.source).length).includes(bad), "body must not contain " + bad);
    }
    assert.ok(!a.body.includes("https://evil.example"), "links are broken up");
    assert.ok(!/[\u{202e}\u{1b}]/u.test(a.body));
    assert.ok(a.body.length < 8000, "body is bounded: " + a.body.length);
    for (const line of a.body.split("\n")) assert.ok(line.length < 700, "line is bounded: " + line.length);
  }
  const claude = p.actions[0].body;
  assert.equal(claude.split("\n").filter((l) => l.startsWith("  - ")).length, 10, "model error lines are capped");
  assert.match(claude, /…/, "long text is cut with an ellipsis");
});

test("cleanText cuts to 300 characters and strips structure", () => {
  assert.equal(cleanText("x".repeat(10000)).length, 300);
  assert.equal(cleanText("a`b|c<d>e@f#g[h]i\\j*k~l"), "abcdefghijkl");
  assert.equal(cleanText("line one\n\n  line two\ttab"), "line one line two tab");
  assert.equal(cleanText("＠admin ＜b＞"), "admin b");
  assert.equal(cleanText(42), "");
  assert.equal(cleanText("see http://x.example/a"), "see http:// x.example/a");
});

test("more than 40 sources opens one body-looks-wrong issue and touches nothing else", () => {
  const sourceIssue = { number: 7, title: "x", body: markerFor("source_01") + "\nfacts" };
  const p = plan(load("many-sources.json"), { issues: [sourceIssue] });
  assert.equal(p.verdict.kind, "oversize");
  assert.equal(p.actions.length, 1);
  assert.equal(p.actions[0].type, "create");
  assert.equal(p.actions[0].title, "Health body looks wrong");
  assert.equal(parseMarker(p.actions[0].body), BODY_KEY);
  // 40 distinct sources is still accepted.
  const forty = { ...load("healthy.json"), sources: { total: 40, failing: Array.from({ length: 40 }, (_, i) => "s" + i), stale: [], neverRan: [] } };
  assert.equal(validateHealth(forty).ok, true);
  const dupes = { ...forty, sources: { total: 40, failing: forty.sources.failing, stale: [], neverRan: ["extra_one"] } };
  assert.equal(validateHealth(dupes).kind, "oversize");
});

test("a source issue is found by its marker, never by its title", () => {
  const lookalike = { number: 3, title: "Source failing: gemini_models", body: "someone typed this by hand" };
  const body = { ...load("healthy.json"), sources: { total: 7, failing: [], stale: ["gemini_models"], neverRan: [] } };
  const p = plan(body, { issues: [lookalike] });
  assert.deepEqual(p.actions.map((a) => [a.type, a.source]), [["create", "gemini_models"]]);
});

test("duplicate open issues for one source are collapsed onto the oldest", () => {
  const body = load("new-tier3-5h.json");
  const [issue] = asIssues(plan(body).actions);
  const p = plan(body, { issues: [{ ...issue, number: 20 }, { ...issue, number: 12 }] });
  assert.deepEqual(p.actions.map((a) => [a.type, a.number]), [["close", 20]]);
  assert.match(p.actions[0].comment, /Duplicate of #12/);
});

test("a health body without a sources object is treated as unreadable", () => {
  assert.equal(validateHealth({ ok: true, db: "up" }).kind, "unavailable");
  assert.equal(validateHealth({ ok: true, db: "up", sources: { failing: "x", stale: [], neverRan: [] } }).kind, "unavailable");
  assert.equal(validateHealth([]).kind, "unavailable");
  assert.equal(validateHealth(null).kind, "unavailable");
});

// ---- runner ------------------------------------------------------------

const runnerPath = join(here, "source-alerts.mjs");
const emptyBin = mkdtempSync(join(tmpdir(), "alerts-nobin-"));
const sandboxEnv = { PATH: emptyBin, HOME: emptyBin };

function run(args) {
  return execFileAsync(process.execPath, [runnerPath, ...args], { env: sandboxEnv, timeout: 30000 }).then(
    (r) => ({ code: 0, stdout: r.stdout, stderr: r.stderr }),
    (e) => ({ code: e.code, stdout: e.stdout ?? "", stderr: e.stderr ?? "" }),
  );
}

const fixture = (name) => join(here, "fixtures", "alerts", name);

test("runner --dry-run prints the plan and changes nothing", async () => {
  const dir = mkdtempSync(join(tmpdir(), "alerts-run-"));
  const issuesFile = join(dir, "issues.json");
  writeFileSync(issuesFile, "[]");
  const r = await run(["--dry-run", "--health-file", fixture("new-tier3-5h.json"), "--issues-file", issuesFile, "--now", NOW.toISOString(), "--repo", "owner/repo"]);
  assert.equal(r.code, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.dryRun, true);
  assert.deepEqual(out.actions.map((a) => [a.type, a.source]), [["create", "frontier_claude"]]);
  assert.deepEqual(out.alerting, ["frontier_claude"]);
});

test("runner exits 1 when gh fails, and 0 when there is nothing to do", async () => {
  const dir = mkdtempSync(join(tmpdir(), "alerts-run-"));
  const issuesFile = join(dir, "issues.json");
  writeFileSync(issuesFile, "[]");
  const failing = await run(["--health-file", fixture("new-tier3-5h.json"), "--issues-file", issuesFile, "--repo", "owner/repo", "--now", NOW.toISOString()]);
  assert.equal(failing.code, 1, "gh is not on the sandbox PATH, so the create must fail");
  assert.match(failing.stderr, /create frontier_claude/);
  const quiet = await run(["--health-file", fixture("healthy.json"), "--issues-file", issuesFile, "--repo", "owner/repo", "--now", NOW.toISOString()]);
  assert.equal(quiet.code, 0, quiet.stderr);
});

test("runner retries unreadable health once, then reports it or recovers", async (t) => {
  let hits = 0;
  let mode = "flaky";
  const server = http.createServer((req, res) => {
    hits += 1;
    if (mode === "down" || (mode === "flaky" && hits === 1)) {
      res.writeHead(503).end("busy");
    } else {
      res.writeHead(200, { "content-type": "application/json" }).end(readFileSync(fixture("healthy.json")));
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const url = "http://127.0.0.1:" + server.address().port + "/api/health";
  const dir = mkdtempSync(join(tmpdir(), "alerts-run-"));
  const issuesFile = join(dir, "issues.json");
  writeFileSync(issuesFile, "[]");
  const args = ["--dry-run", "--health-url", url, "--issues-file", issuesFile, "--retry-delay-seconds", "0", "--now", NOW.toISOString()];

  const flaky = JSON.parse((await run(args)).stdout);
  assert.equal(hits, 2, "one retry");
  assert.deepEqual(flaky.actions, []);

  hits = 0;
  mode = "down";
  const down = JSON.parse((await run(args)).stdout);
  assert.equal(hits, 2, "still only one retry");
  assert.deepEqual(down.actions.map((a) => [a.type, a.source]), [["create", HEALTH_KEY]]);
  assert.match(down.actions[0].body, /HTTP 503/);
});

// ---- acceptance drill ---------------------------------------------------

/** A fake gh: an in-memory list of issues, and a log of every call it received. */
function fakeGh({ issues = [], labels = ["source-alert"], failClose = false, createOutput = null } = {}) {
  const calls = [];
  const state = { issues: issues.map((i) => ({ state: "open", ...i })), labels: [...labels], nextNumber: 500 };
  const ghFn = async (...args) => {
    calls.push(args);
    const [group, verb] = args;
    const flag = (name) => args[args.indexOf(name) + 1];
    if (group === "issue" && verb === "list") {
      return JSON.stringify(state.issues.filter((i) => i.state === "open").map(({ number, title, body }) => ({ number, title, body })));
    }
    // As gh does: no output at all when no label matches the search.
    if (group === "label" && verb === "list") return state.labels.length ? JSON.stringify(state.labels.map((name) => ({ name }))) : "";
    if (group === "label" && verb === "create") {
      state.labels.push(args[2]);
      return "";
    }
    if (group === "issue" && verb === "create") {
      assert.ok(state.labels.includes(flag("--label")), "the label must exist before it is used");
      const number = state.nextNumber++;
      state.issues.push({ number, title: flag("--title"), body: flag("--body"), label: flag("--label"), state: "open", comments: [] });
      return createOutput ?? "https://github.com/owner/repo/issues/" + number + "\n";
    }
    if (group === "issue" && verb === "close") {
      if (failClose) throw new Error("close failed");
      const issue = state.issues.find((i) => i.number === Number(args[2]));
      issue.state = "closed";
      issue.comment = flag("--comment");
      return "";
    }
    throw new Error("unexpected gh call: " + args.join(" "));
  };
  return { ghFn, calls, state };
}

const clockFrom = (...isos) => {
  const queue = isos.map((s) => new Date(s));
  return () => (queue.length > 1 ? queue.shift() : queue[0]);
};

test("drill plan: the issue is what a real alert for drill_test would open, then one recovery close", () => {
  assert.equal(DRILL_KEY, "drill_test");
  const opened = planDrillOpen({ issues: [], now: NOW });
  assert.equal(opened.create.type, "create");
  assert.equal(opened.create.title, "Source failing: drill_test");
  assert.equal(opened.create.label, "source-alert");
  assert.equal(parseMarker(opened.create.body), "drill_test");
  assert.ok(opened.create.body.startsWith("<!-- source-alert:drill_test -->"));

  const issue = { number: 77, title: opened.create.title, body: opened.create.body };
  const close = planDrillRecovery({ issue, now: new Date(NOW.getTime() + 60000) });
  assert.deepEqual([close.type, close.number, close.source], ["close", 77, "drill_test"]);
  assert.match(close.comment, /Recovered: health reported `drill_test` as healthy at 2026-12-12T12:01:00\.000Z/);
});

test("drill plan refuses when any open issue already carries the marker, labelled or not", () => {
  const stray = { number: 4, title: "anything", body: markerFor("drill_test") + "\nleft over" };
  assert.match(planDrillOpen({ issues: [stray], now: NOW }).refused, /#4/);
  // Other sources' issues do not block the drill and are never part of its plan.
  const other = { number: 5, title: "Source failing: gemini_models", body: markerFor("gemini_models") + "\nfacts" };
  assert.ok(planDrillOpen({ issues: [other], now: NOW }).create);
  const close = planDrillRecovery({ issue: { number: 9, title: "t", body: markerFor("drill_test") + "\nx" }, now: NOW });
  assert.equal(close.number, 9);
});

test("drill with a fake gh: opens, then comments and closes only its own issue", async () => {
  const other = { number: 5, title: "Source failing: gemini_models", body: markerFor("gemini_models") + "\nfacts" };
  const { ghFn, calls, state } = fakeGh({ issues: [other], labels: [] });
  const result = await runDrill({ repo: "owner/repo", ghFn, clock: clockFrom("2026-12-12T12:00:00Z", "2026-12-12T12:00:02Z") });
  assert.equal(result.ok, true);
  assert.equal(result.url, "https://github.com/owner/repo/issues/500");
  assert.equal(result.openedAt, "2026-12-12T12:00:00.000Z");
  assert.equal(result.closedAt, "2026-12-12T12:00:02.000Z");

  const mine = state.issues.find((i) => i.number === 500);
  assert.equal(mine.title, "Source failing: drill_test");
  assert.equal(mine.label, "source-alert");
  assert.equal(parseMarker(mine.body), "drill_test");
  assert.equal(mine.state, "closed");
  assert.match(mine.comment, /Recovered: .*2026-12-12T12:00:02\.000Z/);

  const untouched = state.issues.find((i) => i.number === 5);
  assert.equal(untouched.state, "open");
  assert.equal(untouched.comment, undefined);
  const writes = calls.filter((c) => (c[0] === "issue" && c[1] !== "list") || (c[0] === "label" && c[1] === "create"));
  assert.deepEqual(writes.map((c) => c.slice(0, 2).join(" ")), ["label create", "issue create", "issue close"]);
  assert.ok(writes.filter((c) => c[1] === "close").every((c) => c[2] === "500"), "only the drill issue is closed");
  assert.ok(!calls.some((c) => c[1] === "edit"));
});

test("drill with a fake gh refuses, and writes nothing, when the marker is already open", async () => {
  const stray = { number: 4, title: "whatever", body: markerFor("drill_test") + "\nleft over" };
  const { ghFn, calls, state } = fakeGh({ issues: [stray] });
  const result = await runDrill({ repo: "owner/repo", ghFn, clock: clockFrom("2026-12-12T12:00:00Z") });
  assert.equal(result.ok, false);
  assert.match(result.refused, /#4/);
  assert.deepEqual(calls.map((c) => c.slice(0, 2).join(" ")), ["issue list"]);
  assert.equal(state.issues.length, 1);
});

test("drill reports the URL when the close fails, and --dry-run writes nothing", async () => {
  const failing = fakeGh({ failClose: true });
  const result = await runDrill({ repo: "owner/repo", ghFn: failing.ghFn, clock: clockFrom("2026-12-12T12:00:00Z") });
  assert.equal(result.ok, false);
  assert.equal(result.url, "https://github.com/owner/repo/issues/500");
  assert.match(result.error, /close it by hand/);

  const unreadable = fakeGh({ createOutput: "created\n" });
  assert.match((await runDrill({ repo: "owner/repo", ghFn: unreadable.ghFn, clock: clockFrom("2026-12-12T12:00:00Z") })).error, /URL could not be read/);

  const dry = fakeGh();
  const preview = await runDrill({ repo: "owner/repo", dryRun: true, ghFn: dry.ghFn, clock: clockFrom("2026-12-12T12:00:00Z") });
  assert.equal(preview.ok, true);
  assert.deepEqual(preview.actions.map((a) => a.type), ["create", "close"]);
  assert.deepEqual(dry.calls.map((c) => c.slice(0, 2).join(" ")), ["issue list"]);
});

test("runner --drill --dry-run needs no gh and prints the drill plan", async () => {
  const dir = mkdtempSync(join(tmpdir(), "alerts-run-"));
  const issuesFile = join(dir, "issues.json");
  writeFileSync(issuesFile, "[]");
  const r = await run(["--drill", "--dry-run", "--repo", "owner/repo", "--issues-file", issuesFile]);
  assert.equal(r.code, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.actions[0].title, "Source failing: drill_test");
  writeFileSync(issuesFile, JSON.stringify([{ number: 4, title: "x", body: markerFor("drill_test") }]));
  const refused = await run(["--drill", "--dry-run", "--repo", "owner/repo", "--issues-file", issuesFile]);
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /refusing to run the drill/);
});

test("an empty gh listing is an empty list, as gh prints nothing when a search matches no label", () => {
  assert.deepEqual([parseGhList(""), parseGhList("\n"), parseGhList("[]\n"), parseGhList('[{"name":"a"}]')], [[], [], [], [{ name: "a" }]]);
  assert.throws(() => parseGhList('{"message":"Not Found"}'), /did not return a list/);
  assert.throws(() => parseGhList("not json"));
});
