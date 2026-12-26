// /[provider]/changelog: everything recorded for one provider, grouped by day like the home page.

import { desc, eq, sql } from "drizzle-orm";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { tryGetDb } from "@/lib/db";
import { events } from "@/lib/db/schema";
import { eventRecencyDesc } from "@/lib/db/order";
import { Container } from "@/components/ui/container";
import { PageHeader } from "@/components/ui/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { DataUnavailable } from "@/components/ui/data-unavailable";
import { Pager } from "@/components/ui/pager";
import { pageSlice, parsePage, type PageSlice } from "@/lib/paging";
import { UpdateDays } from "@/components/updates/update-days";
import { buildActivity, type ActivityRow } from "@/lib/activity";
import { PROVIDERS, type Provider } from "@/lib/providers";
import { parseProviderParam } from "@/lib/provider-route";
import { getProviderMeta } from "@/lib/provider-meta";

interface PageProps {
  params: Promise<{ provider: string }>;
  searchParams: Promise<{ page?: string | string[] }>;
}

export function generateStaticParams() {
  return PROVIDERS.map((provider) => ({ provider }));
}

export async function generateMetadata({
  params,
}: Pick<PageProps, "params">): Promise<Metadata> {
  const { provider } = await params;
  const p = parseProviderParam(provider);
  return { title: p ? `${getProviderMeta(p).label} changelog` : "Not found" };
}

// ISR — the fastest poller runs every 5 minutes, so a 5-minute revalidate
// window never lags ingest by more than one cycle and lets the CDN serve
// cached HTML. Builds without DATABASE_URL prerender an empty fallback via
// tryGetDb(); the first runtime revalidation fills it in.
export const dynamic = "force-dynamic";

/** Rows on one page. Everything older is on the pages behind it. */
const PAGE_EVENTS = 100;

/** Raw characters of bodyMd fetched per row. The card preview shows at most
 * 280 characters after markdown stripping; 2000 raw characters is a generous
 * cushion for stripped-out fences/links, while avoiding shipping multi-KB
 * release bodies the list never displays. */
const PREVIEW_CHARS = 2000;

async function loadPage(provider: Provider, wanted: number): Promise<{ rows: ActivityRow[]; slice: PageSlice } | null> {
  const db = tryGetDb();
  if (!db) return null;
  try {
    const own = eq(events.provider, provider), slice = pageSlice(await db.$count(events, own), PAGE_EVENTS, wanted);
    // Project only the columns the list cards read — full rows include
    // complete markdown bodies that the changelog list never renders.
    const rows = await db
      .select({
        id: events.id,
        provider: events.provider,
        externalId: events.externalId,
        source: events.source,
        type: events.type,
        title: events.title,
        url: events.url,
        bodyMd: sql<string | null>`left(${events.bodyMd}, ${PREVIEW_CHARS})`,
        publishedAt: events.publishedAt,
        detectedAt: events.detectedAt,
      })
      .from(events)
      .where(own)
      // The ID settles equal times, so that no row falls between two pages.
      .orderBy(eventRecencyDesc, desc(events.id))
      .limit(PAGE_EVENTS)
      .offset(slice.offset);
    return { rows, slice };
  } catch {
    return null;
  }
}

export default async function ChangelogPage({ params, searchParams }: PageProps) {
  const { provider: raw } = await params;
  const provider = parseProviderParam(raw);
  if (!provider) notFound();

  const meta = getProviderMeta(provider);
  const result = await loadPage(provider, parsePage((await searchParams).page));
  const rows = buildActivity(result?.rows ?? []);
  const today = new Date().toISOString().slice(0, 10);

  return (
    <Container>
      <PageHeader
        title={`${meta.label} changelog`}
        description={`Releases, documentation changes, news and status of ${meta.label}, by day. One release is one entry, with all its sources.`}
      />

      {result === null ? (
        <DataUnavailable what="The changelog" />
      ) : rows.length === 0 ? (
        <EmptyState
          title="No events yet"
          description={`Nothing has been ingested from any ${meta.label} source so far.`}
          hint="Pollers run every 5–30 minutes depending on the source."
        />
      ) : (
        <>
          <UpdateDays items={rows} today={today} provider={false} level={2} />
          <Pager path={`/${provider}/changelog`} slice={result.slice} what="the changelog" />
          {result.slice.page === result.slice.pages && <p className="history-ends">This is the oldest entry this tracker has stored.</p>}
        </>
      )}
    </Container>
  );
}
