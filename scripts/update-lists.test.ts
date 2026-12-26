// The lists of updates as a visitor gets them: every page and the feeds over the same stored rows. The database is
// replaced by check-read-coalescing.mjs, and there is no network.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ReactNode } from "react";
import { prerenderToNodeStream } from "react-dom/static";
import HomePage from "@/app/page";
import ProviderPage from "@/app/[provider]/page";
import ChangelogPage from "@/app/[provider]/changelog/page";
import ReleasesPage from "@/app/[provider]/releases/page";
import StatusPage from "@/app/[provider]/status/page";
import type { Event, McpServer } from "@/lib/db/schema";
import { loadFeedEvents, renderRss } from "@/lib/rss";
import { database, type Query } from "./fixtures/read-database";

const DAY = 86_400_000, now = new Date(), ago = (days: number) => new Date(now.getTime() - days * DAY), day = (date: Date) => date.toISOString().slice(0, 10);
let nextId = 1;
const row = (values: Partial<Event>): Event => ({ id: nextId++, provider: "claude", source: "claude_code_changelog", type: "changelog", externalId: `row-${nextId}`, title: "Row", url: "https://example.com/row", bodyMd: null, publishedAt: null, detectedAt: now, contentHash: null, ...values });
const release = (version: string, source: string, publishedAt: Date | null, values: Partial<Event> = {}) => row({ source, externalId: version, title: `v${version}`, publishedAt, ...values });

/** What the database answers to the reads of these pages: rows by source or by id, newest first. */
function store(rows: Event[], servers: Partial<McpServer>[] = []) {
  const when = (event: Event) => (event.publishedAt ?? event.detectedAt).getTime();
  database.available = true;
  database.read = async ({ table, sql, params }: Query) => {
    if (table === "mcp_servers") return servers;
    if (table !== "events") return [];
    const has = (value: unknown) => params.includes(value);
    return rows.filter((event) => {
      if (/"id" in/.test(sql)) return has(event.id);
      if (/"provider" =/.test(sql) && !has(event.provider)) return false;
      if (has("current") && /"external_id" =/.test(sql) !== (event.externalId === "current")) return false;
      return /"source" not in/.test(sql) ? !has(event.source) : !/"source" (?:in|=)/.test(sql) || has(event.source);
    }).sort((a, b) => when(b) - when(a));
  };
}

async function html(page: Promise<ReactNode> | ReactNode): Promise<string> {
  const { prelude } = await prerenderToNodeStream(await page);
  let text = "";
  for await (const chunk of prelude) text += chunk;
  return text;
}
const props = (provider: string, search: Record<string, string> = {}) => ({ params: Promise.resolve({ provider }), searchParams: Promise.resolve(search) });

/** Where `name` stands on a page of updates: the day above each time it is a headline. */
const days = (page: string, name: string) => [...page.matchAll(new RegExp(`>${name.replaceAll(".", "\\.")}<`, "g"))].map((hit) => page.slice(0, hit.index).match(/.*dateTime="(\d{4}-\d\d-\d\d)"/s)?.[1]);

test("only a web address becomes a link, on the pages and in the feeds", async () => {
  const bad = ["data:text/plain,example", "javascript:alert(1)", " javascript:alert(1)", "JAVASCRIPT:alert(1)", "vbscript:x", "file:///etc/passwd", "//example.com/a", "/claude", "https:example.com", "https://example.com/a\nb", ""];
  store([
    ...bad.map((url, i) => row({ source: "anthropic_news", title: `Bad ${i}`, url, publishedAt: ago(i / 100) })),
    release("1.0.0", "npm_claude_code", ago(1), { url: "data:text/html,release" }),
    row({ source: "anthropic_news", title: "Good", url: "https://example.com/good?a=1&b=2", publishedAt: now }),
    row({ source: "anthropic_status", title: "Incident", url: "data:text/html,incident", publishedAt: now }),
    row({ source: "anthropic_status", externalId: "current", title: "Status: Degraded", bodyMd: "Indicator: **degraded**\n\n- [Notice](data:text/html,note) and [page](https://example.com/status)", publishedAt: now }),
  ], [{ id: "a/b", name: "Server", repoUrl: "data:text/html,server", stars: null }]);
  const targets = (text: string) => [...text.matchAll(/<a [^>]*?href="([^"]*)"/g)].map((hit) => hit[1]!).filter((to) => !/^(?:\/(?!\/)|#|https:\/\/)/.test(to));
  for (const page of [HomePage({ searchParams: Promise.resolve({}) }), ProviderPage(props("claude")), ChangelogPage(props("claude")), ReleasesPage(props("claude")), StatusPage(props("claude"))]) assert.deepEqual(targets(await html(page)), []);
  const changelog = await html(ChangelogPage(props("claude")));
  assert.ok(bad.every((_, i) => changelog.includes(`>Bad ${i}<`)), "the entry itself stays, as text");
  assert.ok(changelog.includes('href="https://example.com/good?a=1&amp;b=2"'));
  const status = await html(StatusPage(props("claude")));
  assert.ok(status.includes("Notice") && status.includes('href="https://example.com/status"'));

  const links = [...renderRss(await loadFeedEvents()).matchAll(/<link>(.*?)<\/link>/g)].map((hit) => hit[1]);
  assert.ok(links.includes("https://example.com/good?a=1&amp;b=2"));
  assert.ok(links.every((link) => /^https:\/\//.test(link!) && !link!.includes("example.com/a")), links.join(" "));
});
