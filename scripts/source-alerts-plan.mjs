// Pure decision logic for the source alert runner. No I/O: the caller passes
// the health body, the open alert issues and the clock, and gets back the
// actions to take. scripts/source-alerts.mjs performs them.
//
// Alert state lives in GitHub itself: one open issue per alerting source, found
// again by a hidden marker in its body. Nothing is stored between runs.

export const LABEL = "source-alert";
export const DEFAULT_HEALTH_URL = "https://llm.raizhost.com/api/health";
export const RUNBOOK_PATH = "docs/model-discovery-runbook.md";
export const SOURCE_KEY_RE = /^[a-z0-9_]{1,60}$/;
/** Never act on more sources than this in one run. */
export const MAX_SOURCES = 40;
/** Marker keys for the two non-source issues. They match SOURCE_KEY_RE on purpose. */
export const HEALTH_KEY = "__health__";
export const BODY_KEY = "__body__";
/** The only source key the acceptance drill ever uses. It is never a real source. */
export const DRILL_KEY = "drill_test";

const TITLES = {
  [HEALTH_KEY]: "Health endpoint unavailable",
  [BODY_KEY]: "Health body looks wrong",
};
const MAX_TEXT = 300;
const MAX_PROVIDERS = 20;
const MAX_MODELS = 50;
const MAX_ERROR_LINES = 10;
/** Minutes between scheduled runs of each tier (10 min, 30 min, 2 h). */
const TIER_MINUTES = { 1: 10, 2: 30, 3: 120 };
const KIND_LABEL = { failing: "failing", stale: "stale", neverRan: "never ran" };

export function sourceTitle(source) {
  return TITLES[source] ?? "Source failing: " + source;
}

export function markerFor(source) {
  return "<!-- source-alert:" + source + " -->";
}

/** The source key an issue body is marked with, or null. Titles are never used. */
export function parseMarker(body) {
  if (typeof body !== "string") return null;
  const m = /^<!-- source-alert:([a-z0-9_]{1,60}) -->/.exec(body.replace(/^\u{feff}/u, "").trimStart());
  return m ? m[1] : null;
}

/**
 * Alert threshold in minutes: the larger of 60 and two scheduled runs of the
 * tier (tier 1: 60, tier 2: 60, tier 3: 240). An unknown tier gets the widest.
 */
export function thresholdMinutes(tier) {
  const cadence = TIER_MINUTES[tier];
  return cadence ? Math.max(60, 2 * cadence) : 240;
}

/**
 * Untrusted text -> one short plain line. Removes what could start Markdown
 * structure, a link, a mention, an issue reference or an HTML comment (and so
 * the marker), then cuts to max characters.
 */
export function cleanText(value, max = MAX_TEXT) {
  if (typeof value !== "string") return "";
  let s = value.slice(0, max * 4).normalize("NFKC");
  s = s
    .replace(/[\u{0}-\u{1f}\u{7f}-\u{9f}\u{ad}\u{61c}\u{180e}\u{200b}-\u{200f}\u{2028}-\u{202e}\u{2060}-\u{206f}\u{feff}]/gu, " ")
    .replace(/[`|<>@#\[\]\\*~]/g, "")
    .replace(/\b(https?|ftp):\/\//gi, "$1:// ")
    .replace(/\bwww\./gi, "www .")
    .replace(/\s+/g, " ")
    .trim();
  return s.length > max ? s.slice(0, max - 1).trimEnd() + "\u{2026}" : s;
}

function isoOrNull(value) {
  if (typeof value !== "string" || value.length > 40) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function isObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function bad(kind, reason) {
  return { ok: false, kind, reason };
}

function keysOf(list) {
  return [...new Set(list.filter((k) => typeof k === "string" && SOURCE_KEY_RE.test(k)))].sort();
}

function normalizeFrontier(raw) {
  const out = new Map();
  const providers = isObject(raw) && Array.isArray(raw.providers) ? raw.providers.slice(0, MAX_PROVIDERS) : [];
  for (const p of providers) {
    if (!isObject(p) || typeof p.provider !== "string" || !SOURCE_KEY_RE.test(p.provider)) continue;
    out.set(p.provider, {
      status: cleanText(p.status, 40),
      modelId: cleanText(p.modelId, 80),
      verifiedAt: isoOrNull(p.verifiedAt),
      error: cleanText(p.error),
    });
  }
  return out;
}

function normalizeLineup(raw) {
  const out = new Map();
  const providers = isObject(raw) && Array.isArray(raw.providers) ? raw.providers.slice(0, MAX_PROVIDERS) : [];
  for (const p of providers) {
    if (!isObject(p) || typeof p.provider !== "string" || !SOURCE_KEY_RE.test(p.provider)) continue;
    const errors = [];
    const models = Array.isArray(p.models) ? p.models.slice(0, MAX_MODELS) : [];
    for (const m of models) {
      if (!isObject(m) || !Array.isArray(m.errors)) continue;
      for (const e of m.errors.slice(0, 5)) {
        if (!isObject(e) || errors.length >= MAX_ERROR_LINES) continue;
        errors.push({
          model: cleanText(m.id, 80),
          field: cleanText(e.field, 60),
          error: cleanText(e.error),
          failedAt: isoOrNull(e.failedAt),
        });
      }
    }
    out.set(p.provider, {
      status: cleanText(p.status, 40),
      flagshipId: cleanText(p.flagshipId, 80),
      discoveredAt: isoOrNull(p.discoveredAt),
      discoveryError: cleanText(p.discoveryError),
      errors,
    });
  }
  return out;
}

/**
 * Check the shape of a health body and reduce it to what the planner needs.
 * { ok: true, health } when it can be acted on; otherwise { ok: false, kind, reason }
 * where kind is "unavailable" (unreadable, or database not up) or "oversize"
 * (lists more sources than any real registry, so the body looks wrong).
 */
export function validateHealth(raw) {
  if (!isObject(raw)) return bad("unavailable", "the response is not a JSON object");
  if (raw.db !== "up") {
    const db = typeof raw.db === "string" ? cleanText(raw.db, 20) : "missing";
    return bad("unavailable", "the health body reports db as " + (db || "empty") + " instead of up");
  }
  const sources = raw.sources;
  if (!isObject(sources)) return bad("unavailable", "the health body has no sources object");

  const lists = {};
  const union = new Set();
  for (const name of ["failing", "stale", "neverRan"]) {
    const arr = sources[name];
    if (!Array.isArray(arr)) return bad("unavailable", "sources." + name + " is not a list");
    if (arr.length > MAX_SOURCES) return bad("oversize", "sources." + name + " lists " + arr.length + " entries");
    lists[name] = new Set(keysOf(arr));
    for (const k of lists[name]) union.add(k);
  }
  if (union.size > MAX_SOURCES) return bad("oversize", "the health body lists " + union.size + " distinct problem sources");

  let detail = null;
  if (sources.detail !== undefined) {
    if (!Array.isArray(sources.detail)) return bad("unavailable", "sources.detail is not a list");
    if (sources.detail.length > 500) return bad("oversize", "sources.detail lists " + sources.detail.length + " entries");
    detail = new Map();
    for (const d of sources.detail) {
      if (!isObject(d) || typeof d.source !== "string" || !SOURCE_KEY_RE.test(d.source)) continue;
      const lastGood = typeof d.lastGoodAt === "string" ? Date.parse(d.lastGoodAt) : NaN;
      detail.set(d.source, {
        status: cleanText(d.status, 40),
        tier: d.tier === 1 || d.tier === 2 || d.tier === 3 ? d.tier : null,
        lastRunAt: isoOrNull(d.lastRunAt),
        // Missing or unreadable means there is no evidence of a successful read.
        lastGoodAt: isoOrNull(d.lastGoodAt),
        lastGoodMs: Number.isFinite(lastGood) ? lastGood : null,
      });
    }
  }

  return {
    ok: true,
    health: {
      lists,
      detail,
      frontier: normalizeFrontier(raw.frontier),
      lineup: normalizeLineup(raw.lineup),
    },
  };
}

/**
 * Is this listed source alerting?
 *
 * sources.detail has the source: alerting when there is no good read at all in
 * the last 6 hours (lastGoodAt null), or the newest one is older than the tier
 * threshold.
 *
 * Fallback, when detail is absent or does not list the source (a health
 * endpoint that predates it; production should not see this): the body cannot
 * say how long a source has failed, so only "stale" and "neverRan" alert. Both
 * already mean several scheduled runs without a read. A source that is only
 * "failing" takes no action, because one errored run cannot be told from a long
 * outage.
 */
function evaluateSource(key, kinds, health, nowMs) {
  const d = health.detail ? health.detail.get(key) : undefined;
  if (d) {
    const thresholdMin = thresholdMinutes(d.tier);
    const alerting = d.lastGoodMs === null || (nowMs - d.lastGoodMs) / 60000 > thresholdMin;
    return { alerting, detail: d, thresholdMin };
  }
  const alerting = kinds.includes("stale") || kinds.includes("neverRan");
  return { alerting, detail: null, thresholdMin: null };
}

function providerOf(source) {
  const m = /^(?:frontier|lineup)_([a-z0-9_]{1,60})$/.exec(source);
  return m ? m[1] : null;
}

function safeUrl(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" && u.protocol !== "http:") return DEFAULT_HEALTH_URL;
    u.username = "";
    u.password = "";
    u.search = "";
    u.hash = "";
    return u.href.replace(/[()<>\s`]/g, "");
  } catch {
    return DEFAULT_HEALTH_URL;
  }
}

function tail(nowIso, healthUrl) {
  const url = safeUrl(healthUrl);
  return [
    "- Health: [" + url + "](" + url + ")",
    "- Runbook: `" + RUNBOOK_PATH + "`",
    "- Last checked: " + nowIso,
  ];
}

const code = (text) => "`" + text + "`";

export function buildSourceBody({ source, kinds, detail, thresholdMin, frontier, lineup, nowIso, healthUrl }) {
  const reported = kinds.map((k) => KIND_LABEL[k]);
  const lines = [
    markerFor(source),
    "Health reports this source as " + reported.join(" and ") + ", and it has had no successful read for longer than its alert threshold.",
    "",
    "- Source: " + code(source),
    "- Health reports: " + reported.join(", "),
  ];
  if (detail) {
    lines.push("- Latest run status: " + (detail.status || "unknown"));
    lines.push("- Last good read: " + (detail.lastGoodAt ?? "none in the last 6 hours"));
    lines.push("- Last run: " + (detail.lastRunAt ?? "unknown"));
    lines.push("- Alert threshold: " + thresholdMin + " minutes" + (detail.tier ? " (tier " + detail.tier + ")" : ""));
  } else {
    lines.push("- Last good read: not reported by this version of the health endpoint");
    lines.push("- Alert rule: stale or never run");
  }
  const provider = providerOf(source);
  const f = provider ? frontier.get(provider) : undefined;
  if (f) {
    lines.push(
      "- Frontier profile (" + provider + "): status " + (f.status || "unknown") +
        (f.modelId ? ", model " + code(f.modelId) : "") +
        (f.verifiedAt ? ", verified " + f.verifiedAt : "") +
        (f.error ? ", error: " + f.error : ""),
    );
  }
  const l = provider ? lineup.get(provider) : undefined;
  if (l) {
    lines.push(
      "- Lineup (" + provider + "): status " + (l.status || "unknown") +
        (l.flagshipId ? ", flagship " + code(l.flagshipId) : "") +
        (l.discoveredAt ? ", discovered " + l.discoveredAt : "") +
        (l.discoveryError ? ", discovery error: " + l.discoveryError : ""),
    );
    for (const e of l.errors) {
      lines.push("  - " + code(e.model || "model") + " " + (e.field || "field") + ": " + (e.error || "no detail") + (e.failedAt ? " (failed " + e.failedAt + ")" : ""));
    }
  }
  lines.push(...tail(nowIso, healthUrl));
  return lines.join("\n");
}

function buildProblemBody(source, intro, problem, nowIso, healthUrl) {
  return [markerFor(source), intro, "", "- Problem: " + problem, ...tail(nowIso, healthUrl)].join("\n");
}

// Lines that change on every poll or every check; they are shown but never
// cause an edit. "Last run" would otherwise rewrite the issue every run.
const VOLATILE = /^- (Last run|Last checked):/;

function factsOf(body) {
  return String(body ?? "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .filter((line) => !VOLATILE.test(line))
    .map((line) => line.trimEnd())
    .join("\n")
    .trim();
}

function indexIssues(issues) {
  const open = new Map();
  const duplicates = [];
  const valid = (Array.isArray(issues) ? issues : [])
    .filter((i) => isObject(i) && Number.isInteger(i.number) && typeof i.body === "string")
    .sort((a, b) => a.number - b.number);
  for (const issue of valid) {
    const key = parseMarker(issue.body);
    if (!key) continue;
    if (open.has(key)) duplicates.push({ key, issue, keep: open.get(key).number });
    else open.set(key, issue);
  }
  return { open, duplicates };
}

function upsert(actions, open, source, body) {
  const existing = open.get(source);
  if (!existing) {
    actions.push({ type: "create", source, title: sourceTitle(source), label: LABEL, body });
  } else if (factsOf(existing.body) !== factsOf(body)) {
    actions.push({ type: "edit", source, number: existing.number, body });
  }
}

function closeIssue(actions, issue, source, comment) {
  actions.push({ type: "close", source, number: issue.number, comment });
}

/**
 * health: parsed JSON body (any value) or null; fetchError: why it could not be
 * fetched (string) or null; issues: open issues carrying the label, each
 * { number, title, body }; now: Date or ms. Returns { actions, alerting, verdict }.
 */
export function planActions({ health = null, fetchError = null, issues = [], now, healthUrl = DEFAULT_HEALTH_URL }) {
  const nowMs = now instanceof Date ? now.getTime() : Number(now);
  const nowIso = new Date(nowMs).toISOString();
  const verdict = fetchError ? bad("unavailable", "the request failed: " + (cleanText(String(fetchError), 120) || "no detail")) : validateHealth(health);
  const { open, duplicates } = indexIssues(issues);
  const actions = [];

  if (!verdict.ok) {
    // Nothing else changes: source issues stay as they are, and none is closed
    // because health could not be read.
    const source = verdict.kind === "oversize" ? BODY_KEY : HEALTH_KEY;
    const intro =
      verdict.kind === "oversize"
        ? "The health body lists more sources than any real registry, so no source issue was changed."
        : "The health endpoint could not be read, so source alerts are paused. Open source issues were left as they are.";
    upsert(actions, open, source, buildProblemBody(source, intro, verdict.reason, nowIso, healthUrl));
    return { actions, alerting: [], verdict: { ok: false, kind: verdict.kind, reason: verdict.reason } };
  }

  const h = verdict.health;
  const kindsBySource = new Map();
  for (const name of ["failing", "stale", "neverRan"]) {
    for (const key of h.lists[name]) kindsBySource.set(key, [...(kindsBySource.get(key) ?? []), name]);
  }

  const alerting = [];
  for (const key of [...kindsBySource.keys()].sort()) {
    const kinds = kindsBySource.get(key);
    const ev = evaluateSource(key, kinds, h, nowMs);
    if (!ev.alerting) continue;
    alerting.push(key);
    const body = buildSourceBody({
      source: key,
      kinds,
      detail: ev.detail,
      thresholdMin: ev.thresholdMin,
      frontier: h.frontier,
      lineup: h.lineup,
      nowIso,
      healthUrl,
    });
    upsert(actions, open, key, body);
  }

  // Health reads fine now: recovered sources, and the two problem issues, close.
  for (const [key, issue] of [...open.entries()].sort((a, b) => a[1].number - b[1].number)) {
    if (key === HEALTH_KEY) {
      closeIssue(actions, issue, key, "The health endpoint read fine again at " + nowIso + ". Closing.");
    } else if (key === BODY_KEY) {
      closeIssue(actions, issue, key, "The health body looked normal again at " + nowIso + ". Closing.");
    } else if (!kindsBySource.has(key)) {
      closeIssue(actions, issue, key, "Recovered: health reported " + code(key) + " as healthy at " + nowIso + ". Closing.");
    }
  }
  for (const dup of duplicates) {
    closeIssue(actions, dup.issue, dup.key, "Duplicate of #" + dup.keep + ". Closing.");
  }

  return { actions, alerting, verdict: { ok: true } };
}

/**
 * Acceptance drill, step 1: the issue a real alert for DRILL_KEY would open, or
 * a refusal when any open issue already carries the drill marker. issues is
 * every open issue (labelled or not), so a stray marker is still found.
 */
export function planDrillOpen({ issues = [], now, healthUrl = DEFAULT_HEALTH_URL }) {
  const existing = indexIssues(issues).open.get(DRILL_KEY);
  if (existing) return { refused: "open issue #" + existing.number + " already carries the " + DRILL_KEY + " marker" };
  const nowIso = new Date(now).toISOString();
  const health = {
    ok: false,
    db: "up",
    sources: {
      total: 1,
      failing: [DRILL_KEY],
      stale: [],
      neverRan: [],
      detail: [{ source: DRILL_KEY, tier: 3, status: "error", lastRunAt: nowIso, lastGoodAt: null }],
    },
  };
  const { actions } = planActions({ health, issues: [], now, healthUrl });
  if (actions.length !== 1 || actions[0].type !== "create" || actions[0].source !== DRILL_KEY) {
    throw new Error("the drill did not plan exactly one create for " + DRILL_KEY);
  }
  return { create: actions[0] };
}

/**
 * Acceptance drill, step 2: run the ordinary recovery path on the drill issue
 * alone (health reports no problem), which yields its single comment-and-close.
 */
export function planDrillRecovery({ issue, now, healthUrl = DEFAULT_HEALTH_URL }) {
  const health = { ok: true, db: "up", sources: { total: 1, failing: [], stale: [], neverRan: [] } };
  const { actions } = planActions({ health, issues: [issue], now, healthUrl });
  if (actions.length !== 1 || actions[0].type !== "close" || actions[0].number !== issue.number || actions[0].source !== DRILL_KEY) {
    throw new Error("the drill recovery did not plan exactly one close of #" + issue.number);
  }
  return actions[0];
}
