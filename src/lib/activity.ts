import type { Event } from "@/lib/db/schema";
import { cleanPreview } from "@/components/event-card";
import { incidentSummary } from "@/lib/incidents";
import { getSource } from "@/components/sources";
import { getProviderMeta } from "@/lib/provider-meta";
import { isProvider, type Provider } from "@/lib/providers";
import { webLink } from "@/lib/web-link";
import { parseNewsRow } from "@/lib/whats-new";

export type ActivityCategory = "releases" | "news" | "docs" | "status";
export interface ActivityItem {
  id: string;
  provider: Provider;
  category: ActivityCategory;
  title: string;
  summary: string;
  timestamp: string;
  published: boolean;
  prerelease: boolean;
  sources: { label: string; url: string | null }[];
}

/** The columns of a stored row that an update is made of. */
export type ActivityRow = Pick<Event, "id" | "provider" | "source" | "type" | "title" | "url" | "externalId" | "bodyMd" | "publishedAt" | "detectedAt">;

/** Only group the provider's own CLI sources, never unrelated SDK versions. */
export function cliVersion(
  event: Pick<Event, "provider" | "source" | "title" | "externalId">,
): string | null {
  if (
    !isProvider(event.provider) ||
    !getProviderMeta(event.provider).releaseSources.includes(event.source)
  )
    return null;
  return (
    event.title.match(/\b\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?/)?.[0] ??
    event.externalId.match(/\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?/)?.[0] ??
    null
  );
}

export function activityCategory(source: string): ActivityCategory {
  if (source.includes("status")) return "status";
  if (source.endsWith("news")) return "news";
  if (
    source.includes("docs") ||
    source.includes("models") ||
    source.includes("reference")
  )
    return "docs";
  if (
    source.includes("release") ||
    source.includes("npm") ||
    source.includes("changelog")
  )
    return "releases";
  return "docs";
}

/**
 * A title that says what was updated. Sources differ: a GitHub release is often
 * only "v0.2.205", so its repository names it.
 */
export function plainTitle(title: string, sourceLabel: string): string {
  const repository = sourceLabel.match(/^GitHub · (.+)$/)?.[1];
  if (repository && /^v?\d+\.\d+[\w.+-]*$/i.test(title.trim())) return `${repository} ${title.trim().replace(/^v/i, "")}`;
  return title.replace(/^api\b/, "API");
}
/** The first words of a release note without its headings and package links; empty when nothing else is left. */
export const plainSummary = (text: string) =>
  text.replace(/^(?:what's changed|what’s changed|changelog)\b:?\s*/i, "").replace(/\s*-{3,}\s*(?:PyPI|npm)?:?\s*(?:https?:\/\/\S+)?\s*$/i, "").replace(/^(?:PyPI|npm):\s*https?:\/\/\S+$/i, "").trim();

/** One update: a version of the provider's own tool with all its sources, or a single row. */
export function activityKey(event: Pick<Event, "id" | "provider" | "source" | "title" | "externalId">): string {
  const version = cliVersion(event);
  return version ? `${event.provider}:cli:${version}` : `${event.provider}:${event.id}`;
}

/** Bounded previews and source links cross the server/client boundary, not raw bodies. */
export function buildActivity(rows: readonly ActivityRow[]): ActivityItem[] {
  const grouped = new Map<string, ActivityItem>();
  for (const event of rows) {
    if (!isProvider(event.provider)) continue;
    const version = cliVersion(event);
    const key = activityKey(event);
    const parsed =
      event.source === "anthropic_news" ? parseNewsRow(event) : null;
    const summary = activityCategory(event.source) === "status" ? incidentSummary(event.bodyMd) : plainSummary(cleanPreview(parsed?.summary || event.bodyMd));
    const existing = grouped.get(key);
    const source = { label: getSource(event.source).longLabel, url: webLink(event.url) };
    const timestamp = (event.publishedAt ?? event.detectedAt).toISOString();
    if (existing) {
      if (
        !existing.sources.some(
          (s) => s.label === source.label && s.url === source.url,
        )
      )
        existing.sources.push(source);
      if (summary.length > existing.summary.length) existing.summary = summary;
      // Real publication dates win over ingestion time; don't make an old
      // release newly published just because another source was scraped later.
      if (
        event.publishedAt &&
        (!existing.published || timestamp < existing.timestamp)
      ) {
        existing.timestamp = timestamp;
        existing.published = true;
      } else if (
        !event.publishedAt &&
        !existing.published &&
        timestamp < existing.timestamp
      ) {
        existing.timestamp = timestamp;
      }
      existing.prerelease ||= event.type === "prerelease";
      continue;
    }
    grouped.set(key, {
      id: key,
      provider: event.provider,
      category: version ? "releases" : activityCategory(event.source),
      title: version
        ? `${getProviderMeta(event.provider).toolName} ${version}`
        : plainTitle(parsed?.title ?? event.title, source.label),
      summary,
      timestamp,
      published: event.publishedAt !== null,
      prerelease:
        event.type === "prerelease" ||
        (version !== null && version.split("+")[0].includes("-")),
      sources: [source],
    });
  }
  return [...grouped.values()].sort(
    (a, b) =>
      b.timestamp.localeCompare(a.timestamp) || a.id.localeCompare(b.id),
  );
}

export function filterActivity(
  items: ActivityItem[],
  provider: string,
  category: string,
  query: string,
  prereleases: boolean,
): ActivityItem[] {
  const words = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return items.filter(
    (item) =>
      (provider === "all" || item.provider === provider) &&
      (category === "all" ||
        (category === "changes"
          ? item.category !== "status"
          : item.category === category)) &&
      (prereleases || !item.prerelease) &&
      words.every((word) =>
        `${item.title} ${item.summary} ${item.provider} ${item.sources.map((s) => s.label).join(" ")}`
          .toLocaleLowerCase()
          .includes(word),
      ),
  );
}
