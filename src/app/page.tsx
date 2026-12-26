import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, ArrowUpRight, Clock, Rss } from "lucide-react";
import { and, eq, inArray, ne, or, sql, type SQL } from "drizzle-orm";
import { tryGetDb } from "@/lib/db";
import { events } from "@/lib/db/schema";
import { eventRecencyDesc } from "@/lib/db/order";
import { getCurrentCliVersion } from "@/lib/current-cli";
import { stableCliVersion } from "@/lib/stable-cli";
import { buildActivity, type ActivityRow } from "@/lib/activity";
import { ActivityFeed } from "@/components/home/activity-feed";
import { EmptyState } from "@/components/ui/empty-state";
import { DataUnavailable } from "@/components/ui/data-unavailable";
import type { LoadResult } from "@/lib/load-result";
import { PROVIDERS } from "@/lib/providers";
import { getProviderMeta, getProviderStyle } from "@/lib/provider-meta";
import { JobBoard } from "@/components/board/job-board";
import { PriceBoard } from "@/components/board/price-board";
import { boardLabs } from "@/lib/lineup/board";
import { LABS } from "@/lib/model-directory";
import { LineupSourceNote } from "@/components/lineup/source-note";
import { TaskGuide } from "@/components/lineup/task-guide";
import { getLineup } from "@/lib/lineup/read";
import { readSeason } from "@/lib/season-read";
import { spanFrom, type SpanKey } from "@/lib/season";
import { SeasonChart, SeasonSpans } from "@/components/season/season-chart";
import { formatDay, lineupModels, lineupView, taskGuidance } from "@/lib/lineup/view";

export const metadata: Metadata = {
  title: {
    absolute: "LLM Tracker: compare frontier AI models",
  },
  description:
    "Understand the frontier models from Claude, OpenAI, and Gemini. Compare strengths, tradeoffs, capabilities, and pricing, then follow the latest releases.",
  openGraph: { title: "LLM Tracker: compare frontier AI models", description: "Explore the models. Understand the tradeoffs. Choose for your work." },
};

// Live DB reads; bounded caching remains owned by next.config.ts.
export const dynamic = "force-dynamic";

/** The feed holds this many days whole, and never fewer rows of a provider than FEED_ROWS. */
const FEED_DAYS = 7, FEED_ROWS = 18, FEED_MAX = 150, MODEL_DAYS = 30, DAY_MS = 86_400_000;
/** The list shows at most 280 characters of a text once its Markdown is gone. */
const FEED_CHARS = 2000;

async function loadCrossProviderFeed(now: Date): Promise<LoadResult<ActivityRow>> {
  const db = tryGetDb();
  if (!db) return null;
  const columns = { id: events.id, provider: events.provider, externalId: events.externalId, source: events.source, type: events.type, title: events.title, url: events.url, bodyMd: sql<string | null>`left(${events.bodyMd}, ${FEED_CHARS})`, publishedAt: events.publishedAt, detectedAt: events.detectedAt };
  const since = (days: number) => new Date(now.getTime() - days * DAY_MS), when = (row: ActivityRow) => row.publishedAt ?? row.detectedAt;
  try {
    const slices = await Promise.all(
      PROVIDERS.map(async (provider) => {
        const meta = getProviderMeta(provider);
        // Sample ordinary updates separately so bursts of nightly/alpha builds
        // cannot evict every stable release before the UI filters are applied.
        const prerelease = and(
          inArray(events.source, [...meta.releaseSources]),
          or(
            eq(events.type, "prerelease"),
            sql`${events.title} ~ '[0-9]+[.][0-9]+[.][0-9]+-'`,
          ),
        )!;
        const newest = (where: SQL | undefined, limit: number) => db.select(columns).from(events).where(and(eq(events.provider, provider), where)).orderBy(eventRecencyDesc).limit(limit);
        const [regular, preview, status, models] = await Promise.all([
          newest(and(ne(events.source, meta.statusSource), sql`not coalesce(${prerelease}, false)`), FEED_MAX),
          newest(prerelease, 6),
          newest(eq(events.source, meta.statusSource), 3),
          // A new model stays in the feed when a busy week of tool releases follows it.
          !meta.modelsSource ? [] : newest(and(eq(events.source, meta.modelsSource), sql`coalesce(${events.publishedAt}, ${events.detectedAt}) >= ${since(MODEL_DAYS).toISOString()}`), 12),
        ]);
        return [...regular.filter((row, i) => i < FEED_ROWS || when(row) >= since(FEED_DAYS)), ...preview, ...status, ...models];
      }),
    );
    return [...new Map(slices.flat().map((row) => [row.id, row])).values()];
  } catch {
    return null;
  }
}

// Sent whole, without Suspense or a loading.tsx: a placeholder is swapped by
// script, so without JavaScript the page would stay empty.
export default async function HomePage({ searchParams }: { searchParams: Promise<{ span?: string | string[] }> }) {
  const span = spanFrom((await searchParams).span);
  const now = new Date();
  const asOf = now.toISOString().slice(0, 10);
  return (
    <div className="overview-page">
      <section className="season-hero" aria-labelledby="season-heading">
        <div className="season-hero-words">
          <h1 id="season-heading">Watch the frontier grow.</h1>
          <p>Everything Claude, OpenAI and Gemini ship, read from their own sources. See what changed, then find the model that fits your work.</p>
          <div className="season-hero-actions"><Link href="/compare" className="frontier-button">Compare models <ArrowRight size={18} aria-hidden /></Link><a href="#latest-updates" className="frontier-secondary">Latest updates</a></div>
          <SeasonSpans span={span} />
        </div>
        <SeasonPanel span={span} />
      </section>
      <FrontierOpening asOf={asOf} />
      <div className="frontier-updates-heading" id="latest-updates"><h2 id="activity-heading">Latest updates</h2><Link href="/subscribe" className="intro-subscribe"><Rss size={16} aria-hidden />Follow the feed <ArrowUpRight size={16} aria-hidden /></Link></div>
      <LatestUpdates asOf={asOf} />
    </div>
  );
}

async function SeasonPanel({ span }: { span: SpanKey }) {
  const season = await readSeason(span, await getLineup());
  return season ? <SeasonChart season={season} /> : <DataUnavailable what="The release history" />;
}

async function FrontierOpening({ asOf }: { asOf: string }) {
  // null: the lineups could not be read. Never bundled or older data instead.
  const providers = lineupView(await getLineup(), asOf);
  const flagships = (providers ?? []).flatMap((p) => (p.flagship ? [p.flagship] : []));
  const models = lineupModels(providers), days = Object.fromEntries((providers ?? []).map((p) => [p.provider, p.discoveredAt ? formatDay(p.discoveredAt) : ""]));
  const labs = boardLabs(providers ?? [], asOf), jobRows = labs.flatMap((lab) => lab.rows).map(({ id, name, provider, rates, limits, price }) => ({ id, name, provider, rates, limits, missing: price.text }));
  return <><section className="board-section" aria-labelledby="cost-heading">
    <div className="board-heading"><h2 id="cost-heading">What does it cost?</h2><p>{models.length ? `Pick a job and see what it costs with each of the ${models.length} current models, at the prices their makers publish.` : "What the current models cost, at the prices their makers publish."} These are prices for software that uses a model. The chat apps have their own monthly plans.</p></div>
    {providers === null ? <DataUnavailable what="The model lineup" /> : <>
      {jobRows.length > 0 && <JobBoard rows={jobRows} names={LABS} />}
      <div className="board-heading is-second"><h2 id="price-heading">The list prices</h2></div>
      <PriceBoard labs={labs} names={LABS} day={days} />
      {flagships.length > 0 && <LineupSourceNote models={flagships} />}
    </>}
  </section>{flagships.length > 0 && <TaskGuide tasks={taskGuidance(flagships, asOf)} />}</>;
}

// Feed reads are independent of the shared frontier snapshot.
async function LatestUpdates({ asOf }: { asOf: string }) {
  const [feed, versions] = await Promise.all([
    loadCrossProviderFeed(new Date()),
    Promise.all(PROVIDERS.map(async (provider) => stableCliVersion(await getCurrentCliVersion(provider)))),
  ]);
  return (
      <div className="overview-grid">
        <section className="min-w-0" aria-labelledby="activity-heading">
          {feed === null ? (
            <DataUnavailable what="The update feed" />
          ) : feed.length === 0 ? (
            <EmptyState
              icon={Clock}
              title="No updates recorded yet"
              description="Browse a provider’s resources below, or check back for recent activity."
            />
          ) : (
            <ActivityFeed items={buildActivity(feed)} today={asOf} />
          )}
        </section>
        <aside className="overview-sidebar" aria-label="Provider resources">
          <section className="toolkit" aria-labelledby="toolkit-heading">
            <h2 id="toolkit-heading">Command line tools</h2>
            <ul>
              {PROVIDERS.map((provider, i) => {
                const { toolName, label } = getProviderMeta(provider);
                return (
                  <li key={provider} style={getProviderStyle(provider)}>
                    <p>
                      <Link href={`/${provider}`}><span className="provider-dot" aria-hidden />{toolName}</Link>
                      <Link href={`/${provider}/releases`} className="toolkit-version" aria-label={`${toolName} releases${versions[i] ? `, newest is ${versions[i]}` : ""}`}>{versions[i] ?? "Releases"}</Link>
                    </p>
                    <nav aria-label={`${label} resources`}>
                      <Link href={`/${provider}`}>Commands</Link>
                      <Link href={`/${provider}/models`}>Models</Link>
                      <Link href={`/${provider}/status`}>Status</Link>
                    </nav>
                  </li>
                );
              })}
            </ul>
            <p className="toolkit-note">
              Versions are the newest stable releases on npm. “Date not stated” means that the source gave none, so the update stands at the day it was first seen.{" "}
              {/* Health is a JSON route handler, not a client page. */}
              {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
              <a href="/api/health">Tracker health</a>
            </p>
          </section>
        </aside>
      </div>
  );
}
