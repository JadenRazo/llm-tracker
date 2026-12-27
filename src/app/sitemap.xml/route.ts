// GET /sitemap.xml: every page a search engine should know, with one page per model.

import { listGuides, listTips, type ContentItem } from "@/lib/content";
import { getTimeline } from "@/lib/model-timeline-read";
import { PROVIDERS } from "@/lib/providers";
import { siteUrl } from "@/lib/rss";

export const runtime = "nodejs";
// The models come from the live DB; the CDN keeps the answer for the time stated below.
export const dynamic = "force-dynamic";

interface Entry { path: string; changed?: string }
const articles = (section: "guides" | "tips", items: readonly ContentItem[]): Entry[] =>
  items.map(({ slug, frontmatter }) => ({ path: `/${frontmatter.provider}/${section}/${slug}`, changed: frontmatter.verifiedAt ?? frontmatter.date }));

export async function GET(): Promise<Response> {
  const known = await getTimeline();
  // Without the models this would be a short list, and a search engine would take the other pages for gone.
  if (!known) return new Response("The list of pages cannot be read right now. Please try again in a few minutes.", { status: 503, headers: { "Cache-Control": "no-store" } });
  const guides = listGuides(), tips = listTips(), has = (items: readonly ContentItem[], provider: string) => items.some((item) => item.frontmatter.provider === provider);
  const entries: Entry[] = [
    ...["/", "/compare", "/history", "/subscribe"].map((path) => ({ path })),
    ...PROVIDERS.flatMap((provider) => ["", "/models", "/releases", "/changelog", "/status", ...(has(guides, provider) ? ["/guides"] : []), ...(has(tips, provider) ? ["/tips"] : [])].map((section) => ({ path: `/${provider}${section}` }))),
    ...articles("guides", guides),
    ...articles("tips", tips),
    // An alias opens the page of the model it stands for, which is in the list itself.
    ...[...known.models, ...known.undated].filter((model) => !model.alias).map((model) => ({ path: `/models/${model.id}` })),
  ];
  // Every part of an address here is a slug or a model ID: letters, digits, "-", "." and "_". None needs escaping.
  const urls = entries.map(({ path, changed }) => `  <url><loc>${siteUrl()}${path}</loc>${changed ? `<lastmod>${changed}</lastmod>` : ""}</url>`);
  return new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`, {
    headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=600" },
  });
}
