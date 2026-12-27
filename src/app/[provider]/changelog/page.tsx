// /[provider]/changelog: everything recorded for one provider, grouped by day like the home page.

import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { tryGetDb } from "@/lib/db";
import { Container } from "@/components/ui/container";
import { PageHeader } from "@/components/ui/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { DataUnavailable } from "@/components/ui/data-unavailable";
import { Pager } from "@/components/ui/pager";
import { alternates } from "@/lib/alternates";
import { isPageAddress, pageHref, pageSlice, parsePage, type PageSlice } from "@/lib/paging";
import { UpdateDays } from "@/components/updates/update-days";
import { activityKey, buildActivity, type ActivityItem } from "@/lib/activity";
import { PREVIEW_CHARS, providerRows, withTexts } from "@/lib/updates-read";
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

export async function generateMetadata({ params, searchParams }: PageProps): Promise<Metadata> {
  const { provider } = await params;
  const p = parseProviderParam(provider);
  return p ? { title: `${getProviderMeta(p).label} changelog`, description: `Releases, documentation changes, news and status of ${getProviderMeta(p).label}, by day.`, alternates: alternates(pageHref(`/${p}/changelog`, parsePage((await searchParams).page))) } : { title: "Not found" };
}

// ISR — the fastest poller runs every 5 minutes, so a 5-minute revalidate
// window never lags ingest by more than one cycle and lets the CDN serve
// cached HTML. Builds without DATABASE_URL prerender an empty fallback via
// tryGetDb(); the first runtime revalidation fills it in.
export const dynamic = "force-dynamic";

/** Updates on one page. Everything older is on the pages behind it. */
const PAGE_UPDATES = 60;

/**
 * One page of updates. A release has up to three rows, from npm, the changelog and GitHub, and their times can be weeks
 * apart. So all rows are put together first, without their texts, and the page is a cut of the finished list.
 */
async function loadPage(provider: Provider, wanted: number): Promise<{ items: ActivityItem[]; slice: PageSlice } | null> {
  const db = tryGetDb();
  if (!db) return null;
  try {
    const rows = await providerRows(db, provider);
    const known = buildActivity(rows), slice = pageSlice(known.length, PAGE_UPDATES, wanted);
    const shown = new Set(known.slice(slice.offset, slice.offset + PAGE_UPDATES).map((item) => item.id));
    return { items: buildActivity(await withTexts(db, rows.filter((row) => shown.has(activityKey(row))), PREVIEW_CHARS)), slice };
  } catch {
    return null;
  }
}

export default async function ChangelogPage({ params, searchParams }: PageProps) {
  const { provider: raw } = await params;
  const provider = parseProviderParam(raw);
  if (!provider) notFound();

  const meta = getProviderMeta(provider);
  const { page } = await searchParams, result = await loadPage(provider, parsePage(page));
  if (result && !isPageAddress(page, result.slice.page)) redirect(pageHref(`/${provider}/changelog`, result.slice.page));
  const rows = result?.items ?? [];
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
          hint="Each source is checked every 10 minutes to every 2 hours."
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
