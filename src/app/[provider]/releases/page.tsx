// Version-grouped release ladder, scoped to one provider. Merges that
// provider's npm / CHANGELOG / GitHub-release sources into one entry per
// version (Claude: claude-code; OpenAI: Codex; Gemini: gemini-cli). The notes
// are shown as plain text within one budget for the page, each with a link to
// its source: see src/lib/release-ladder.ts for why.

import { eq, sql } from "drizzle-orm";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { tryGetDb } from "@/lib/db";
import { events } from "@/lib/db/schema";
import { eventRecencyDesc } from "@/lib/db/order";
import { ReleaseLadder } from "@/components/release-ladder";
import { MAX_VERSIONS, RELEASE_NOTE_CHARS, groupByVersion, ladderView, type ReleaseRow } from "@/lib/release-ladder";
import { Container } from "@/components/ui/container";
import { EmptyState } from "@/components/ui/empty-state";
import { DataUnavailable } from "@/components/ui/data-unavailable";
import type { LoadResult } from "@/lib/load-result";
import { PageHeader } from "@/components/ui/page-header";
import { PROVIDERS, type Provider } from "@/lib/providers";
import { parseProviderParam } from "@/lib/provider-route";
import { getProviderMeta } from "@/lib/provider-meta";

interface PageProps {
  params: Promise<{ provider: string }>;
  searchParams: Promise<{ versions?: string | string[] }>;
}

/** Versions shown before a reader asks for the rest. All of them come to more than a megabyte. */
const FIRST_VERSIONS = 15;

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

async function loadReleases(provider: Provider): Promise<LoadResult<ReleaseRow>> {
  const db = tryGetDb();
  if (!db) return null;
  const sources = getProviderMeta(provider).releaseSources;
  try {
    // Fetch each source's newest rows SEPARATELY rather than taking one flat
    // recency-ordered window across all of them. A single chatty source starved
    // the others out of the window: Claude's changelog carries ~370 rows to
    // npm's ~160, so a flat LIMIT returned changelog entries almost exclusively
    // and the ladder showed no npm or GitHub rows at all. Per-source fetches
    // also make the page immune to a bulk re-ingest flattening every timestamp.
    const perSource = await Promise.all(
      sources.map((source) =>
        db
          .select({
            id: events.id,
            source: events.source,
            title: events.title,
            url: events.url,
            externalId: events.externalId,
            // The start of the notes, and whether they go on: the page shows them as plain text within a budget.
            bodyMd: sql<string | null>`left(${events.bodyMd}, ${RELEASE_NOTE_CHARS})`,
            bodyCut: sql<boolean>`coalesce(char_length(${events.bodyMd}) > ${RELEASE_NOTE_CHARS}, false)`,
            publishedAt: events.publishedAt,
            detectedAt: events.detectedAt,
          })
          .from(events)
          .where(sql`${events.provider} = ${provider} and ${eq(events.source, source)}`)
          .orderBy(eventRecencyDesc)
          .limit(MAX_VERSIONS),
      ),
    );
    return perSource.flat();
  } catch {
    return null;
  }
}

export default async function ReleasesPage({ params, searchParams }: PageProps) {
  const { provider: raw } = await params;
  const provider = parseProviderParam(raw);
  if (!provider) notFound();

  const meta = getProviderMeta(provider);
  const result = await loadReleases(provider);
  const versions = groupByVersion(result ?? []).slice(0, MAX_VERSIONS);
  const all = (await searchParams).versions === "all";
  const groups = ladderView(all ? versions : versions.slice(0, FIRST_VERSIONS)), older = versions.length - groups.length;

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
      ) : groups.length === 0 ? (
        <EmptyState
          title="No releases yet"
          description="The release ladder merges npm, CHANGELOG, and GitHub once ingest completes."
          hint="Polled every 30 minutes."
        />
      ) : (
        <>
          <ReleaseLadder provider={provider} groups={groups} />
          {older > 0 && <p className="release-more"><Link href={`/${provider}/releases?versions=all`} prefetch={false} scroll={false} className="load-more">Show older versions <span>{older} more</span></Link></p>}
        </>
      )}
    </Container>
  );
}
