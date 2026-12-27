// RSS 2.0 rendering for the event feed.
//
// The footer advertised "RSS · coming soon" with no route behind it; this makes
// the promise true rather than deleting it. One shared builder serves the
// cross-provider feed at /rss.xml and the per-provider feeds at
// /{provider}/rss.xml.

import type { ActivityRow } from "@/lib/activity";
import { tryGetDb } from "@/lib/db";
import { getProviderMeta } from "@/lib/provider-meta";
import type { Provider } from "@/lib/providers";
import { clip } from "@/lib/release-ladder";
import { newestRows, updateTime } from "@/lib/updates-read";
import { webLink } from "@/lib/web-link";

/** Feed length. Enough for a reader to catch up after a week away. */
const FEED_LIMIT = 50;
/**
 * Characters of a title and of a text. The response of the function that renders the feed may not exceed 6 MB, and a
 * character takes up to 6 bytes in XML: with these, 50 entries of any content stay under 3 MB.
 */
const TITLE_CHARS = 300, TEXT_CHARS = 5000;

export function siteUrl(): string {
  return (process.env.NEXT_PUBLIC_SITE_URL ?? "https://llm.raizhost.com").replace(/\/$/, "");
}

/** Text for XML: the five predefined entities, and without the characters XML does not allow, such as the colour codes of a terminal. */
function xmlEscape(value: string): string {
  return value
    .replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** The answer at the address of a feed. One that could not be read is not empty: readers would believe it and the CDN would keep it. */
export async function feedResponse(provider?: Provider): Promise<Response> {
  const db = tryGetDb();
  // One character more than a text shows, which tells that it goes on.
  const rows = db && await newestRows(db, FEED_LIMIT, provider, TEXT_CHARS + 1).catch(() => null);
  if (!rows) return new Response("The feed cannot be read right now. Please try again in a few minutes.", { status: 503, headers: { "Cache-Control": "no-store" } });
  return new Response(renderRss(rows, provider), {
    headers: {
      "Content-Type": "application/rss+xml; charset=utf-8",
      "Cache-Control": "public, s-maxage=300, stale-while-revalidate=600",
    },
  });
}

function renderRss(rows: readonly ActivityRow[], provider?: Provider): string {
  const base = siteUrl();
  const label = provider ? getProviderMeta(provider).label : "Claude, OpenAI & Gemini";
  const title = provider ? `LLM Tracker: ${label}` : "LLM Tracker";
  const feedPath = provider ? `/${provider}/rss.xml` : "/rss.xml";
  const description = provider
    ? `Releases, docs, models, and status for ${label}, tracked by LLM Tracker.`
    : "What's shipping across Claude, OpenAI & Gemini — releases, CLIs, models, docs, and status.";

  // Newest item's timestamp, not "now": a feed whose lastBuildDate moves on every
  // request tells aggregators the feed changed when it did not.
  const newest = rows[0] ? updateTime(rows[0]) : null;

  const items = rows
    .map((ev) => {
      const date = updateTime(ev);
      const link = webLink(ev.url) ?? `${base}/${ev.provider}/changelog`;
      // Stable, globally unique guid — (source, external_id) is the table's own
      // uniqueness contract, so it survives re-scrapes and row-id changes.
      const guid = `${base}/e/${encodeURIComponent(ev.source)}/${encodeURIComponent(ev.externalId)}`;
      return [
        "    <item>",
        `      <title>${xmlEscape(clip(ev.title, TITLE_CHARS).text)}</title>`,
        `      <link>${xmlEscape(link)}</link>`,
        `      <guid isPermaLink="false">${xmlEscape(guid)}</guid>`,
        `      <pubDate>${date.toUTCString()}</pubDate>`,
        `      <category>${xmlEscape(ev.provider)}</category>`,
        `      <source url="${xmlEscape(`${base}${feedPath}`)}">${xmlEscape(ev.source)}</source>`,
        ev.bodyMd ? `      <description>${xmlEscape(clip(ev.bodyMd, TEXT_CHARS).text)}</description>` : "",
        "    </item>",
      ]
        .filter(Boolean)
        .join("\n");
    })
    .join("\n");

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    "  <channel>",
    `    <title>${xmlEscape(title)}</title>`,
    `    <link>${xmlEscape(`${base}${provider ? `/${provider}` : ""}`)}</link>`,
    `    <description>${xmlEscape(description)}</description>`,
    "    <language>en</language>",
    `    <atom:link href="${xmlEscape(`${base}${feedPath}`)}" rel="self" type="application/rss+xml" />`,
    newest ? `    <lastBuildDate>${newest.toUTCString()}</lastBuildDate>` : "",
    items,
    "  </channel>",
    "</rss>",
    "",
  ]
    .filter((line) => line !== "")
    .join("\n");
}
