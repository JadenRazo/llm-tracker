// /[provider]/status — provider service status + incident history. Reads the
// provider's status source (anthropic_status / openai_status / gemini_status).

import { and, eq, ne } from "drizzle-orm";
import { MDXRemote } from "next-mdx-remote/rsc";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { notFound, redirect } from "next/navigation";
import { tryGetDb } from "@/lib/db";
import { events } from "@/lib/db/schema";
import { eventRecencyDesc } from "@/lib/db/order";
import type { Event } from "@/lib/db/schema";
import { sanitizeMdx } from "@/lib/mdx-sanitize";
import { webLink } from "@/lib/web-link";
import { Container } from "@/components/ui/container";
import { PageHeader } from "@/components/ui/page-header";
import { SectionHeading } from "@/components/ui/section-heading";
import { EmptyState } from "@/components/ui/empty-state";
import { DataUnavailable } from "@/components/ui/data-unavailable";
import { RelativeTime } from "@/components/ui/relative-time";
import { Pager } from "@/components/ui/pager";
import { alternates } from "@/lib/alternates";
import { isPageAddress, pageHref, pageSlice, parsePage, type PageSlice } from "@/lib/paging";
import { UpdateDays } from "@/components/updates/update-days";
import { buildActivity } from "@/lib/activity";
import { PROVIDERS } from "@/lib/providers";
import { parseProviderParam } from "@/lib/provider-route";
import { getProviderMeta } from "@/lib/provider-meta";

interface PageProps {
  params: Promise<{ provider: string }>;
  searchParams: Promise<{ page?: string | string[] }>;
}

/** Incidents on one page. Older ones are on the pages behind it. */
const PAGE_INCIDENTS = 50;

export function generateStaticParams() {
  return PROVIDERS.map((provider) => ({ provider }));
}

export async function generateMetadata({ params, searchParams }: PageProps): Promise<Metadata> {
  const { provider } = await params;
  const p = parseProviderParam(provider);
  return p ? { title: `${getProviderMeta(p).label} status`, description: `The state of ${getProviderMeta(p).label} right now, from its own status page, and its latest incidents.`, alternates: alternates(pageHref(`/${p}/status`, parsePage((await searchParams).page))) } : { title: "Not found" };
}

// ISR — the status source is polled every 10 or 30 minutes, but a fresh incident
// should surface quickly, so use a 60-second revalidate window. Builds without
// DATABASE_URL prerender an empty fallback via tryGetDb(); the first runtime
// revalidation fills it in.
// Rendered per request (no ISR). This app runs as a Lambda container image with a
// READ-ONLY filesystem, so Next's incremental cache cannot persist a regeneration:
// any container with a cold cache served the build-time prerender, which CI produces
// with no DATABASE_URL and is therefore EMPTY. Whether a visitor saw data was a coin
// flip on container age, and CloudFront then pinned whichever answer it drew. The
// origin now always renders live DB data; the CDN owns caching via the explicit,
// bounded Cache-Control set for this path in next.config.ts.
export const dynamic = "force-dynamic";

/** The note repeats what the provider's incident feed says: a link in it is as untrusted as a stored address. */
const NoteLink = ({ href, children }: { href?: string; children?: ReactNode }) => (webLink(href) ? <a href={href}>{children}</a> : <>{children}</>);

type StatusTone = "operational" | "degraded" | "outage" | "neutral";

interface ToneMeta {
  color: string;
  pulse: boolean;
}

const TONE_META: Record<StatusTone, ToneMeta> = {
  operational: { color: "var(--color-leaf)", pulse: false },
  degraded: { color: "var(--color-adobe)", pulse: true },
  outage: { color: "var(--color-terra)", pulse: true },
  neutral: { color: "var(--color-text-muted)", pulse: false },
};

function classifyStatus(title: string | null | undefined): StatusTone {
  if (!title) return "neutral";
  const s = title.toLowerCase();
  if (s.includes("major") || s.includes("outage") || s.includes("critical")) {
    return "outage";
  }
  if (s.includes("degraded") || s.includes("partial") || s.includes("minor")) {
    return "degraded";
  }
  if (s.includes("operational")) return "operational";
  return "neutral";
}

async function loadStatus(
  source: string,
  wanted: number,
): Promise<{ current: Event | null; incidents: Event[]; slice: PageSlice } | null> {
  const db = tryGetDb();
  if (!db) return null;
  try {
    const past = and(eq(events.source, source), ne(events.externalId, "current"))!;
    const slice = pageSlice(await db.$count(events, past), PAGE_INCIDENTS, wanted);
    const [currentRows, incidentRows] = await Promise.all([
      db
        .select()
        .from(events)
        .where(and(eq(events.source, source), eq(events.externalId, "current")))
        .limit(1),
      db
        .select()
        .from(events)
        .where(past)
        .orderBy(eventRecencyDesc)
        .limit(PAGE_INCIDENTS)
        .offset(slice.offset),
    ]);
    return { current: currentRows[0] ?? null, incidents: incidentRows, slice };
  } catch {
    return null;
  }
}

export default async function StatusPage({ params, searchParams }: PageProps) {
  const { provider: raw } = await params;
  const provider = parseProviderParam(raw);
  if (!provider) notFound();

  const meta = getProviderMeta(provider);
  const { page } = await searchParams, status = await loadStatus(meta.statusSource, parsePage(page));
  if (status && !isPageAddress(page, status.slice.page)) redirect(pageHref(`/${provider}/status`, status.slice.page));
  const current = status?.current ?? null;
  const incidents = status?.incidents ?? [];
  const tone = classifyStatus(current?.title);
  const toneMeta = TONE_META[tone];
  // The first line repeats the title as a code word; what follows it, if anything, explains the source.
  const note = current?.bodyMd?.replace(/^Indicator: \*\*[^*]*\*\*\s*/, "");

  return (
    <Container>
      <PageHeader
        title={`${meta.label} status`}
        description={`What ${meta.label} says about itself right now, and its latest incidents. Checked every ${meta.statusMinutes} minutes.`}
      />

      <div className="space-y-[var(--space-section)]">
        <section className="animate-in">
          {current ? (
            <div className="status-now" style={{ ["--tone" as string]: toneMeta.color }}>
              <h2><span className={toneMeta.pulse ? "status-dot animate-pulse-dot" : "status-dot"} aria-hidden />{current.title.replace(/^Status:\s*/i, "")}</h2>
              {note ? <div className="prose"><MDXRemote source={sanitizeMdx(note)} components={{ a: NoteLink }} /></div> : null}
              <p className="status-seen">First seen <RelativeTime date={current.publishedAt ?? current.detectedAt} className="inline" /></p>
            </div>
          ) : status === null ? (
            <DataUnavailable what="The status snapshot" />
          ) : (
            <EmptyState
              title="Status stream warming up"
              description="No status snapshot has landed yet."
              hint={`The ${meta.label} status source is polled every ${meta.statusMinutes} minutes.`}
            />
          )}
        </section>

        <section className="animate-in">
          <SectionHeading title="Recent incidents" />
          {status === null ? (
            <DataUnavailable what="Incident history" />
          ) : incidents.length === 0 ? (
            <EmptyState
              title="All clear"
              description="No incidents recorded yet."
              hint={`Checked every ${meta.statusMinutes} minutes. Anything new shows up here first.`}
            />
          ) : (
            <>
              <UpdateDays items={buildActivity(incidents)} today={new Date().toISOString().slice(0, 10)} provider={false} />
              <Pager path={`/${provider}/status`} slice={status.slice} what="incidents" />
              {status.slice.page === status.slice.pages && <p className="history-ends">This is the oldest incident this tracker has stored.</p>}
            </>
          )}
        </section>
      </div>
    </Container>
  );
}
