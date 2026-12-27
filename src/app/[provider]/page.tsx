import { desc, sql } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight, Clock } from "lucide-react";
import { tryGetDb } from "@/lib/db";
import {
  cliReference,
  mcpServers,
  type McpServer,
} from "@/lib/db/schema";
import { listGuides } from "@/lib/content";
import { getCurrentCliVersion } from "@/lib/current-cli";
import { stableCliVersion } from "@/lib/stable-cli";
import { CommandGrid, type Command } from "@/components/home/command-grid";
import { getAliases } from "@/lib/doc-aliases";
import { McpGrid } from "@/components/home/mcp-grid";
import { EmptyState } from "@/components/ui/empty-state";
import { DataUnavailable } from "@/components/ui/data-unavailable";
import { UpdateDays } from "@/components/updates/update-days";
import { ArticleList } from "@/components/ui/article-list";
import { buildActivity, type ActivityRow } from "@/lib/activity";
import { PREVIEW_CHARS, newestRows } from "@/lib/updates-read";
import { SectionHeading } from "@/components/ui/section-heading";
import { DEFAULT_PROVIDER, PROVIDERS, type Provider } from "@/lib/providers";
import { parseProviderParam } from "@/lib/provider-route";
import { getProviderMeta } from "@/lib/provider-meta";

interface PageProps {
  params: Promise<{ provider: string }>;
}
export function generateStaticParams() {
  return PROVIDERS.map((provider) => ({ provider }));
}
export async function generateMetadata({
  params,
}: PageProps): Promise<Metadata> {
  const provider = parseProviderParam((await params).provider);
  return provider
    ? {
        title: getProviderMeta(provider).toolName,
        description: `Explore ${getProviderMeta(provider).toolName} commands, models, guides, and recent updates.`,
      }
    : { title: "Not found" };
}
// The database is read per request; the CDN owns bounded caching.
export const dynamic = "force-dynamic";

interface ProviderFeed {
  mcp: McpServer[];
  commands: Command[];
  recent: ActivityRow[];
}
async function loadFeed(provider: Provider): Promise<ProviderFeed | null> {
  const db = tryGetDb();
  if (!db) return null;
  try {
    const [mcp, cliRef, recent] = await Promise.all([
      provider === DEFAULT_PROVIDER
        ? db.select().from(mcpServers).orderBy(desc(mcpServers.rank)).limit(9)
        : Promise.resolve([] as McpServer[]),
      db
        .select({ id: cliReference.id, kind: cliReference.kind, name: cliReference.name, description: cliReference.description, usage: cliReference.usage, docsUrl: cliReference.docsUrl, metadata: cliReference.metadata })
        .from(cliReference)
        .where(
          sql`${cliReference.provider} = ${provider} and ${cliReference.deprecatedAt} is null`,
        )
        // All of them: a limit here dropped the oldest first, which are the ones everybody uses.
        .orderBy(desc(cliReference.firstSeenAt)),
      newestRows(db, 16, provider, PREVIEW_CHARS),
    ]);
    // Hundreds of rows go to the browser: of the notes on an entry the box shows the other names only.
    const commands = cliRef.map(({ metadata, ...row }): Command => {
      const aliases = getAliases(metadata);
      return aliases.length > 0 ? { ...row, metadata: { aliases } } : row;
    });
    return { mcp, commands, recent };
  } catch {
    return null;
  }
}

export default async function ProviderHomePage({ params }: PageProps) {
  const provider = parseProviderParam((await params).provider);
  if (!provider) notFound();
  const meta = getProviderMeta(provider);
  const [feed, observedCli] = await Promise.all([
    loadFeed(provider),
    getCurrentCliVersion(provider),
  ]);
  const latestCli = stableCliVersion(observedCli);
  const guides = listGuides()
    .filter((g) => g.frontmatter.provider === provider)
    .slice(0, 3);
  return (
    <div
      className="provider-page"
    >
      <header className="page-head provider-head">
        <h1>{meta.toolName}.</h1>
        <p>Every command, what changed, and how to get more out of it.</p>
        <Link href={`/${provider}/releases`} prefetch={false} className="tool-version">
          <span>{latestCli ? "Newest version" : "Releases"}</span>
          <strong>{latestCli ?? "See all"}</strong>
          <span>Release notes <ArrowRight size={14} aria-hidden /></span>
        </Link>
      </header>
      {feed === null ? (
        <DataUnavailable what={`${meta.label} reference data`} />
      ) : null}
      <div className="space-y-[var(--space-section)]">
        <section id="reference" className="scroll-mt-40">
          <SectionHeading
            title="Commands"
            action={
              <span className="text-ui-sm text-[var(--color-text-muted)]">
                Select one for its usage and docs
              </span>
            }
          />
          {feed ? <CommandGrid key={provider} items={feed.commands} /> : null}
        </section>
        {guides.length > 0 ? (
          <section id="guides" className="scroll-mt-40">
            <SectionHeading
              title="Guides"
              action={
                <Link
                  href={`/${provider}/guides`}
                  className="quiet-link inline-flex gap-2"
                >
                  All guides
                  <ArrowRight size={15} aria-hidden />
                </Link>
              }
            />
            <ArticleList base={`/${provider}/guides`} articles={guides} />
          </section>
        ) : null}
        <section id="recent" className="scroll-mt-40">
          <SectionHeading
            title="What changed"
            action={
              <Link
                href={`/${provider}/changelog`}
                prefetch={false}
                className="quiet-link inline-flex gap-2"
              >
                Full changelog
                <ArrowRight size={15} aria-hidden />
              </Link>
            }
          />
          {feed ? (
            feed.recent.length ? (
              <UpdateDays items={buildActivity(feed.recent).slice(0, 6)} today={new Date().toISOString().slice(0, 10)} provider={false} />
            ) : (
              <EmptyState
                icon={Clock}
                title="No updates recorded yet"
                description={`Recent ${meta.label} activity will appear here when available.`}
              />
            )
          ) : null}
        </section>
        {feed && feed.mcp.length > 0 ? (
          <section id="mcp" className="scroll-mt-40">
            <SectionHeading title="MCP servers" />
            <McpGrid servers={feed.mcp} />
          </section>
        ) : null}
      </div>
    </div>
  );
}
