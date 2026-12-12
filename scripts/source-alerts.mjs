#!/usr/bin/env node
// Reads the public health body and keeps one GitHub issue per failing source:
// opened when a source has had no successful read for longer than its
// threshold, updated only when the reported facts change, closed on recovery.
// The decisions are made by source-alerts-plan.mjs; this file does the I/O.
//
//   node scripts/source-alerts.mjs [--dry-run] [--health-file path] [--health-url url]
//        [--repo owner/name] [--issues-file path] [--now iso] [--retry-delay-seconds n]
//   node scripts/source-alerts.mjs --drill [--dry-run] [--repo owner/name]
//
// --drill is the acceptance test: it opens the issue a real alert for the
// source key drill_test would open, then runs the recovery path on it (one
// comment, close) and prints the issue URL and both times. It never reads
// health, refuses when an open issue already carries the drill marker, and
// touches no other issue.
//
// Exit 0 when the run completed (even if issues were opened), 1 when the run
// itself failed (for example gh failed).

import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { parseArgs, promisify } from "node:util";
import {
  DEFAULT_HEALTH_URL,
  LABEL,
  parseMarker,
  planActions,
  planDrillOpen,
  planDrillRecovery,
  validateHealth,
} from "./source-alerts-plan.mjs";

const execFileAsync = promisify(execFile);
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 15_000;
const GH_TIMEOUT_MS = 60_000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Runs the gh CLI with an argument array (no shell) and resolves its stdout. */
export async function gh(...ghArgs) {
  const { stdout } = await execFileAsync("gh", ghArgs, { timeout: GH_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 });
  return stdout;
}

/**
 * A gh --json list. gh prints nothing at all, not [], when a list that it
 * filters itself has no match (seen with `gh label list --search`, gh 2.95.0).
 */
export function parseGhList(out) {
  const text = String(out ?? "").trim();
  if (!text) return [];
  const list = JSON.parse(text);
  if (!Array.isArray(list)) throw new Error("gh did not return a list");
  return list;
}

/** One attempt to read the health body: { body } or { error }. */
async function readHealthOnce(args) {
  if (args["health-file"]) {
    try {
      return { body: JSON.parse(readFileSync(args["health-file"], "utf8")) };
    } catch (err) {
      return { error: "could not read the health file: " + (err instanceof Error ? err.message : String(err)) };
    }
  }
  try {
    const res = await fetch(args["health-url"], {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) return { error: "HTTP " + res.status };
    const reader = res.body.getReader();
    const chunks = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) {
        await reader.cancel();
        return { error: "the response is larger than " + MAX_BODY_BYTES + " bytes" };
      }
      chunks.push(value);
    }
    try {
      return { body: JSON.parse(Buffer.concat(chunks).toString("utf8")) };
    } catch {
      return { error: "the response is not JSON" };
    }
  } catch (err) {
    return { error: err instanceof Error && err.name === "TimeoutError" ? "the request timed out" : "the request failed" };
  }
}

/** Read health; when it is unreadable or db is not up, retry once after a pause. */
async function readHealth(args) {
  const attempt = async () => {
    const r = await readHealthOnce(args);
    if (r.error) return { fetchError: r.error, health: null };
    return { fetchError: null, health: r.body };
  };
  const isBad = (r) => r.fetchError !== null || validateHealth(r.health).kind === "unavailable";
  let result = await attempt();
  // A file does not change between attempts, so only the network is retried.
  if (isBad(result) && !args["health-file"]) {
    const delay = Math.max(0, Number(args["retry-delay-seconds"]) || 0) * 1000;
    console.error("health unreadable, retrying in " + delay / 1000 + "s");
    await sleep(delay);
    result = await attempt();
  }
  return result;
}

function readJsonFile(path) {
  if (!path || !existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

async function listOpenIssues(repo, args, ghFn = gh) {
  if (args["issues-file"]) {
    const issues = readJsonFile(args["issues-file"]);
    if (!Array.isArray(issues)) throw new Error("--issues-file must hold a JSON array");
    return issues;
  }
  if (!repo) throw new Error("no repository: set GITHUB_REPOSITORY or pass --repo");
  const out = await ghFn("issue", "list", "--repo", repo, "--label", LABEL, "--state", "open", "--limit", "200", "--json", "number,title,body");
  const issues = parseGhList(out);
  // The label can only be set by someone with triage access; the marker is
  // still required, so an unrelated labelled issue is ignored.
  return issues.filter((i) => parseMarker(i.body) !== null);
}

async function ensureLabel(repo, ghFn = gh) {
  const out = await ghFn("label", "list", "--repo", repo, "--search", LABEL, "--json", "name", "--limit", "100");
  if (parseGhList(out).some((l) => l.name === LABEL)) return;
  await ghFn("label", "create", LABEL, "--repo", repo, "--color", "B60205", "--description", "A data source has stopped reading its upstream");
}

async function execute(repo, actions, ghFn = gh) {
  const failures = [];
  const done = [];
  if (actions.some((a) => a.type === "create")) {
    try {
      await ensureLabel(repo, ghFn);
    } catch (err) {
      failures.push("label: " + firstLine(err));
    }
  }
  for (const a of actions) {
    try {
      if (a.type === "create") {
        await ghFn("issue", "create", "--repo", repo, "--title", a.title, "--body", a.body, "--label", a.label);
      } else if (a.type === "edit") {
        await ghFn("issue", "edit", String(a.number), "--repo", repo, "--body", a.body);
      } else if (a.type === "close") {
        await ghFn("issue", "close", String(a.number), "--repo", repo, "--reason", "completed", "--comment", a.comment);
      }
      done.push(a.type + " " + a.source + (a.number ? " #" + a.number : ""));
    } catch (err) {
      failures.push(a.type + " " + a.source + ": " + firstLine(err));
    }
  }
  return { done, failures };
}

function firstLine(err) {
  const text = err && typeof err === "object" && "stderr" in err && err.stderr ? String(err.stderr) : err instanceof Error ? err.message : String(err);
  return text.split("\n")[0].slice(0, 200);
}

/**
 * The acceptance drill. ghFn and clock are injectable so the unit tests can run
 * it against a fake gh. Resolves { ok, ... }; never throws for an expected
 * refusal. Only the drill_test issue is ever created, edited or closed.
 */
export async function runDrill({ repo, dryRun = false, ghFn = gh, clock = () => new Date(), healthUrl = DEFAULT_HEALTH_URL, issuesFile = null }) {
  if (!repo) throw new Error("no repository: set GITHUB_REPOSITORY or pass --repo");
  let issues;
  if (issuesFile) {
    issues = readJsonFile(issuesFile);
    if (!Array.isArray(issues)) throw new Error("--issues-file must hold a JSON array");
  } else {
    // Every open issue, labelled or not, so a stray marker is still found.
    issues = parseGhList(await ghFn("issue", "list", "--repo", repo, "--state", "open", "--limit", "500", "--json", "number,title,body"));
  }
  const openedAt = clock();
  const opened = planDrillOpen({ issues, now: openedAt, healthUrl });
  if (opened.refused) return { ok: false, refused: opened.refused };
  if (dryRun) {
    const pretend = { number: 0, title: opened.create.title, body: opened.create.body };
    const close = planDrillRecovery({ issue: pretend, now: clock(), healthUrl });
    return { ok: true, dryRun: true, actions: [opened.create, { ...close, number: "<new issue>" }] };
  }

  await ensureLabel(repo, ghFn);
  const created = (await ghFn("issue", "create", "--repo", repo, "--title", opened.create.title, "--body", opened.create.body, "--label", opened.create.label)).trim();
  const url = created.split("\n").pop().trim();
  const number = Number((/\/issues\/(\d+)$/.exec(url) ?? [])[1]);
  if (!Number.isInteger(number) || number < 1) {
    return { ok: false, error: "gh created an issue but its URL could not be read; look for the open issue titled " + opened.create.title };
  }

  // The ordinary recovery path, applied to the drill issue alone.
  const closedAt = clock();
  const close = planDrillRecovery({ issue: { number, title: opened.create.title, body: opened.create.body }, now: closedAt, healthUrl });
  try {
    await ghFn("issue", "close", String(close.number), "--repo", repo, "--reason", "completed", "--comment", close.comment);
  } catch (err) {
    return { ok: false, url, openedAt: openedAt.toISOString(), error: "opened but could not close; close it by hand: " + firstLine(err) };
  }
  return { ok: true, url, openedAt: openedAt.toISOString(), closedAt: closedAt.toISOString() };
}

async function main() {
  const { values: args } = parseArgs({
    options: {
      "dry-run": { type: "boolean", default: false },
      "drill": { type: "boolean", default: false },
      "health-file": { type: "string" },
      "health-url": { type: "string", default: DEFAULT_HEALTH_URL },
      "repo": { type: "string" },
      "issues-file": { type: "string" },
      "now": { type: "string" },
      "retry-delay-seconds": { type: "string", default: "60" },
    },
  });
  const repo = args.repo ?? process.env.GITHUB_REPOSITORY ?? "";
  if (repo && !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) throw new Error("invalid repository name");

  if (args.drill) {
    const result = await runDrill({ repo, dryRun: args["dry-run"], healthUrl: args["health-url"], issuesFile: args["issues-file"] ?? null });
    console.log(JSON.stringify(result, null, 2));
    if (result.refused) console.error("refusing to run the drill: " + result.refused);
    if (result.error) console.error(result.error);
    return result.ok ? 0 : 1;
  }

  const now = args.now ? new Date(args.now) : new Date();
  if (Number.isNaN(now.getTime())) throw new Error("--now is not a date");

  const { health, fetchError } = await readHealth(args);
  const issues = await listOpenIssues(repo, args);
  const plan = planActions({ health, fetchError, issues, now, healthUrl: args["health-url"] });

  if (args["dry-run"]) {
    console.log(JSON.stringify({ dryRun: true, repo: repo || null, now: now.toISOString(), verdict: plan.verdict, alerting: plan.alerting, actions: plan.actions }, null, 2));
    return 0;
  }
  if (!repo) throw new Error("no repository: set GITHUB_REPOSITORY or pass --repo");

  const { done, failures } = await execute(repo, plan.actions);
  console.log(JSON.stringify({ verdict: plan.verdict, alerting: plan.alerting, done, failures }));
  if (failures.length > 0) {
    console.error(failures.join("\n"));
    return 1;
  }
  return 0;
}

// Run only when started as a script, so the tests can import runDrill.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(
    (code) => process.exit(code),
    (err) => {
      console.error("source-alerts failed: " + firstLine(err));
      process.exit(1);
    },
  );
}
