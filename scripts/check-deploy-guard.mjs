// The deploy job checks out the commit CI ran on and assumes the production deploy role.
// CI also runs on pull requests, and a pull request from a fork whose branch is called
// "main" reports head_branch "main". So the job's guard must require all four of: CI
// succeeded, the CI run was a push, the branch is main, the run came from this repository.
//
// This check fails on the ordinary ways of losing that: a condition removed, an "||" added
// (also on a continuation line), a second job, another trigger, another workflow that asks
// for the cloud identity. It reads text, not YAML, and it runs from the files of the change
// under test, so it catches mistakes. It is not a defence against someone who edits the
// workflow and this file together; review of workflow changes is.
import { readFileSync, readdirSync } from "node:fs";

const dir = new URL("../.github/workflows/", import.meta.url);
const file = "deploy.yml";
const lines = readFileSync(new URL(file, dir), "utf8").split("\n");
const failures = [];
const fail = (message) => failures.push(message);

const wanted =
  "github.event_name == 'workflow_dispatch' || " +
  "(github.event.workflow_run.conclusion == 'success' && " +
  "github.event.workflow_run.event == 'push' && " +
  "github.event.workflow_run.head_branch == 'main' && " +
  "github.event.workflow_run.head_repository.full_name == github.repository)";

// A top-level block: from its own line to the next line that starts in column 0.
const block = (key) => {
  const start = lines.findIndex((line) => line === `${key}:`);
  if (start === -1) return null;
  let end = start + 1;
  while (end < lines.length && !/^\S/.test(lines[end])) end += 1;
  return { start, end };
};
// Keys one level down (two spaces), comments aside, with quotes and anything after the colon dropped.
const keysIn = ({ start, end }) =>
  lines
    .slice(start + 1, end)
    .filter((line) => /^ {2}[^\s#]/.test(line))
    .map((line) => line.trim().replace(/^["']?([^"':\s]+)["']?\s*:.*$/, "$1"));

const on = block("on");
if (!on) fail(`${file} has no plain "on:" block`);
else {
  const triggers = keysIn(on).sort().join(",");
  if (triggers !== "workflow_dispatch,workflow_run") fail(`unexpected triggers in ${file}: ${triggers}`);
}

const jobs = block("jobs");
if (!jobs) fail(`${file} has no plain "jobs:" block`);
else {
  const names = keysIn(jobs);
  if (names.join(",") !== "deploy") fail(`expected the one job "deploy" in ${file}, found: ${names.join(", ")}`);
  // Every job-level "if" (four spaces) inside the jobs block. There must be exactly one, in folded form.
  const ifs = [];
  for (let i = jobs.start + 1; i < jobs.end; i += 1) if (/^ {4}["']?if["']?\s*:/.test(lines[i])) ifs.push(i);
  if (ifs.length !== 1 || lines[ifs[0]] !== "    if: >-") {
    fail(`the deploy job needs exactly one guard, written "    if: >-" (found ${ifs.length})`);
  } else {
    // The folded value runs to the next line indented four spaces or less. Blank lines and
    // deeper lines belong to it, so an "|| true" slipped in below the guard is read here too.
    const guard = [];
    let i = ifs[0] + 1;
    for (; i < jobs.end && !/^ {0,4}\S/.test(lines[i]); i += 1) if (lines[i].trim()) guard.push(lines[i].trim());
    const joined = guard.join(" ").replace(/\s+/g, " ");
    if (joined !== wanted) fail(`the deploy guard is not the reviewed one.\n  found:  ${joined}\n  wanted: ${wanted}`);
  }
}

// No other workflow may ask for the cloud identity: the deploy role trusts the repository's
// main, not one workflow file.
for (const other of readdirSync(dir)) {
  if (other === file) continue;
  const text = readFileSync(new URL(other, dir), "utf8");
  if (/id-token|role-to-assume|configure-aws-credentials/.test(text)) {
    fail(`${other} asks for a cloud identity; only ${file} may, behind its guard`);
  }
}

if (failures.length) {
  console.error(failures.map((f) => `check-deploy-guard: ${f}`).join("\n"));
  process.exit(1);
}
console.log("check-deploy-guard: one job, two triggers, and the reviewed guard on the deploy job");
