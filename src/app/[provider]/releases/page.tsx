// Version-grouped release ladder, scoped to one provider. Merges that
// provider's npm / CHANGELOG / GitHub-release sources into one entry per
// version (Claude: claude-code; OpenAI: Codex; Gemini: gemini-cli). The notes
// are shown as plain text within one budget for the page, each with a link to
// its source: see src/lib/release-ladder.ts for why.

import { and, eq, inArray, sql } from "drizzle-orm";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ArrowUpRight } from "lucide-react";
import { tryGetDb } from "@/lib/db";
import { events } from "@/lib/db/schema";
import { ReleaseLadder } from "@/components/release-ladder";
import { RELEASE_NOTE_CHARS, VERSIONS_PER_PAGE, groupByVersion, ladderView, type GroupView, type ReleaseRow } from "@/lib/release-ladder";
import { pageSlice, parsePage, type PageSlice } from "@/lib/paging";
import { Container } from "@/components/ui/container";
import { EmptyState } from "@/components/ui/empty-state";
import { DataUnavailable } from "@/components/ui/data-unavailable";
import { Pager } from "@/components/ui/pager";
import { PageHeader } from "@/components/ui/page-header";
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

export async function generateMetadata({ params }: Pick<PageProps, "params">): Promise<Metadata> {
  const { provider } = await params;
  const p = parseProviderParam(provider);
  return { title: p ? `${getProviderMeta(p).toolName} releases` : "Not found" };
}

// Rendered per request (no ISR). This app runs as a Lambda container image with a
// READ-ONLY filesystem, so Next's incremental cache cannot persist a regeneration:
// any container with a cold cache served the build-time prerender, which CI produces
// with no DATABASE_URL and is therefore EMPTY. Whether a visitor saw data was a coin
// flip on container age, and CloudFront then pinned whichever answer it drew. The
// origin now always renders live DB data; the CDN owns caching via the explicit,
// bounded Cache-Control set for this path in next.config.ts.
export const dynamic = "force-dynamic";

/**
 * One page of versions. The versions of every stored row are read first, without
 * their notes, because a page is a cut of the merged list: no single source
 * knows where its fifteenth version stands. The notes are read for that page
 * only, and only their start: the page shows them as plain text within a budget.
 */
async function loadReleases(provider: Provider, wanted: number): Promise<{ groups: GroupView[]; slice: PageSlice } | null> {
  const db = tryGetDb();
  if (!db) return null;
  try {
    const rows = await db
      .select({ id: events.id, source: events.source, title: events.title, url: events.url, externalId: events.externalId, publishedAt: events.publishedAt, detectedAt: events.detectedAt })
      .from(events)
      .where(and(eq(events.provider, provider), inArray(events.source, [...getProviderMeta(provider).releaseSources])));
    const versions = groupByVersion(rows.map((row): ReleaseRow => ({ ...row, bodyMd: null, bodyCut: false })));
    const slice = pageSlice(versions.length, VERSIONS_PER_PAGE, wanted), shown = versions.slice(slice.offset, slice.offset + VERSIONS_PER_PAGE);
    const ids = shown.flatMap((version) => version.events.map((event) => event.id));
    const notes = new Map(!ids.length ? [] : (await db
      .select({ id: events.id, bodyMd: sql<string | null>`left(${events.bodyMd}, ${RELEASE_NOTE_CHARS})`, bodyCut: sql<boolean>`coalesce(char_length(${events.bodyMd}) > ${RELEASE_NOTE_CHARS}, false)` })
      .from(events)
      .where(inArray(events.id, ids))).map((row) => [row.id, row]));
    return { slice, groups: ladderView(shown.map((version) => ({ ...version, events: version.events.map((event) => ({ ...event, ...notes.get(event.id) })) }))) };
  } catch {
    return null;
  }
}

export default async function ReleasesPage({ params, searchParams }: PageProps) {
  const { provider: raw } = await params;
  const provider = parseProviderParam(raw);
  if (!provider) notFound();

  const meta = getProviderMeta(provider);
  const result = await loadReleases(provider, parsePage((await searchParams).page));

  return (
    <Container>
      <PageHeader
        title={`${meta.toolName} releases`}
        description="Newest first, one entry per version, with the notes of every source that lists it."
        actions={meta.releaseLinks.map((link) => (
          <a key={link.href} href={link.href} target="_blank" rel="noopener noreferrer">{link.label}<ArrowUpRight size={14} aria-hidden /></a>
        ))}
      />

      {result === null ? (
        <DataUnavailable what="The release ladder" />
      ) : result.groups.length === 0 ? (
        <EmptyState
          title="No releases yet"
          description="The release ladder merges npm, CHANGELOG, and GitHub once ingest completes."
          hint="Polled every 30 minutes."
        />
      ) : (
        <>
          <ReleaseLadder provider={provider} groups={result.groups} />
          <Pager path={`/${provider}/releases`} slice={result.slice} what="releases" />
          {result.slice.page === result.slice.pages && <p className="history-ends">These are the oldest versions this tracker has stored. The full history is on {meta.releaseLinks.map((link, i) => <span key={link.href}>{i > 0 && " and "}<a href={link.href} target="_blank" rel="noopener noreferrer">{link.label}</a></span>)}.</p>}
        </>
      )}
    </Container>
  );
}
