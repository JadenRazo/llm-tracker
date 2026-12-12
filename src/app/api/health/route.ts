// GET /api/health — liveness + ingest-health probe.
//
// This endpoint is wired to THREE consumers with different needs:
//   - the AWS Lambda Web Adapter readiness check (AWS_LWA_READINESS_CHECK_PATH)
//   - the Docker HEALTHCHECK
//   - external uptime monitors
//
// The first two must not be failed by a degraded dependency: returning non-200
// when Postgres is unreachable would stop the container from ever becoming
// ready, converting a degraded site into a total outage. So the HTTP status
// stays 200 and the JSON body carries the verdict — monitors assert on
// `"ok":true`, not on the status code.
//
// The body reports ingest health, not just "the process is up". The incident
// this was written for: `openai_codex_npm` failed every run for weeks and the
// whole site rendered empty states, while this endpoint answered
// `{"ok":true,"db":"up"}` and the deploy smoke test saw HTTP 200. A probe that
// cannot go red is not a probe.

import { NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { tryGetDb } from "@/lib/db";
import { lineupHealth, lineupReasons } from "@/lib/lineup/health";
import { benchmarkHealth } from "@/lib/benchmarks/read";
import { SOURCE_REGISTRY } from "@/lib/sources/registry";
import { LAST_GOOD_LOOKBACK_SECONDS, staleSources, type SourceState } from "@/lib/source-health";

export const runtime = "nodejs";
// Never cached: a stale "ok" masks an outage.
export const dynamic = "force-dynamic";

/** The slowest tier runs every 2h, so no poll inside 3h means the scheduler is stuck. */
const MAX_POLL_AGE_SECONDS = 3 * 60 * 60;
const iso = (value: string | Date | null | undefined) => {
  const time = value ? new Date(value).getTime() : NaN;
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
};
/** A source erroring this long has stopped being a blip. */
const MAX_SOURCE_ERROR_AGE_SECONDS = 6 * 60 * 60;

export async function GET(): Promise<NextResponse> {
  const headers = { "Cache-Control": "no-store" };
  const db = tryGetDb();
  if (!db) {
    return NextResponse.json(
      { ok: false, db: "down", reason: "no database handle", lastPollAt: null },
      { headers },
    );
  }

  try {
    // Latest run per registry source, in one round trip.
    //
    // Deliberately NOT `select distinct on (source) … order by source, started_at desc`:
    // that ORDER BY mixes directions (source ASC, started_at DESC), which the
    // (source ASC, started_at ASC) index cannot serve, so Postgres seq-scanned and
    // quicksorted the whole table — 625 ms at 211k rows, on every probe, and the
    // Route53 health check probes this route every ~2 s. Driving the lookup from
    // the registry keys instead makes it ~28 single-direction index probes (~2 ms),
    // flat in table size. Sources that leave the registry drop out of `failing`,
    // which matches `neverRan` already being registry-driven.
    //
    // `array[…]` is built with sql.join because drizzle expands a bare JS-array
    // param into a `($1, $2, …)` record, which cannot cast to text[].
    const registryKeys = sql.join(
      SOURCE_REGISTRY.map((d) => sql`${d.key}`),
      sql`, `,
    );
    //
    // `lastGoodAt` is the newest run that read its source. It only looks back as
    // far as the widest stale window, so each probe stays a short index range
    // scan even for a source that has never succeeded.
    const latest = await db.execute<SourceState>(sql`
      select s.key as source, r.status, r.started_at as "startedAt", g.started_at as "lastGoodAt"
      from unnest(array[${registryKeys}]::text[]) as s(key)
      cross join lateral (
        select status, started_at
        from poller_runs
        where source = s.key
        order by started_at desc
        limit 1
      ) r
      left join lateral (
        select started_at
        from poller_runs
        where source = s.key
          and status in ('ok', 'unchanged')
          and started_at >= now() - make_interval(secs => ${LAST_GOOD_LOOKBACK_SECONDS})
        order by started_at desc
        limit 1
      ) g on true
    `);
    const rows = (latest.rows ?? []) as unknown as SourceState[];

    const now = Date.now();
    const lastPollAt = rows.reduce<Date | null>((acc, r) => {
      const d = new Date(r.startedAt);
      return !acc || d > acc ? d : acc;
    }, null);
    const lastPollAgeSeconds = lastPollAt
      ? Math.round((now - lastPollAt.getTime()) / 1000)
      : null;

    const failing = rows
      .filter((r) => r.status === "error")
      .filter((r) => (now - new Date(r.startedAt).getTime()) / 1000 <= MAX_SOURCE_ERROR_AGE_SECONDS * 4)
      .map((r) => r.source)
      .sort();

    // A source in the registry that has NEVER run is as broken as one erroring.
    const known = new Set(rows.map((r) => r.source));
    const neverRan = SOURCE_REGISTRY.map((d) => d.key)
      .filter((k) => !known.has(k))
      .sort();

    // Stale means "has not READ its source for three scheduled runs". Counting
    // any run as fresh hid `gemini_models` for two weeks: it ran on time, parsed
    // nothing, and recorded "skipped". A source already listed as failing is
    // not repeated here.
    const stale = staleSources(rows, now).filter((key) => !failing.includes(key));
    const lineup = await lineupHealth(db).catch(() => ({ ok: false, providers: [], reason: "Lineup state unavailable" }));
    const reasons: string[] = [];
    if (!lineup.ok) reasons.push(...("reason" in lineup ? ["lineup: state unavailable"] : lineupReasons(lineup)));
    if (stale.length) reasons.push(`sources stale: ${stale.join(", ")}`);
    if (lastPollAgeSeconds === null) reasons.push("no poller run recorded");
    else if (lastPollAgeSeconds > MAX_POLL_AGE_SECONDS) {
      reasons.push(`no poller run in ${lastPollAgeSeconds}s`);
    }
    if (failing.length > 0) reasons.push(`sources failing: ${failing.join(", ")}`);
    if (neverRan.length > 0) reasons.push(`sources never run: ${neverRan.join(", ")}`);

    return NextResponse.json(
      {
        ok: reasons.length === 0,
        db: "up",
        lastPollAt: lastPollAt?.toISOString() ?? null,
        lastPollAgeSeconds,
        sources: {
          total: SOURCE_REGISTRY.length, failing, neverRan, stale,
          // Every registry source with its latest run and latest good read, for alerting.
          detail: SOURCE_REGISTRY.map((d) => {
            const row = rows.find((r) => r.source === d.key);
            return { source: d.key, tier: d.tier, status: row?.status ?? null, lastRunAt: iso(row?.startedAt), lastGoodAt: iso(row?.lastGoodAt) };
          }),
        },
        lineup,
        // Detail only. A benchmark feed that stops refreshing already appears
        // under `sources.failing` or `sources.stale`, which decide `ok`.
        benchmarks: await benchmarkHealth(db),
        ...(reasons.length > 0 ? { reasons } : {}),
      },
      { headers },
    );
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        db: "down",
        reason: err instanceof Error ? err.message : String(err),
        lastPollAt: null,
      },
      { headers },
    );
  }
}
