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
import { PgDialect } from "drizzle-orm/pg-core";
import { GET as allFeed } from "@/app/rss.xml/route";
import { GET as providerFeed } from "@/app/[provider]/rss.xml/route";
import { GET as sitemap } from "@/app/sitemap.xml/route";
import { eventRecencyDesc } from "@/lib/db/order";
import { pageHref } from "@/lib/paging";
import { getProviderMeta } from "@/lib/provider-meta";
import { PROVIDERS } from "@/lib/providers";
import { SOURCE_REGISTRY } from "@/lib/sources/registry";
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
const props = (provider: string, search: Record<string, string | readonly string[]> = {}) => ({ params: Promise.resolve({ provider }), searchParams: Promise.resolve(search) });

const feed = async (provider?: string) => (provider ? providerFeed(new Request("https://example.com"), props(provider)) : allFeed());
const xml = async (provider?: string) => (await feed(provider)).text();

/** Where `name` stands on a page of updates: the day above each time it is a headline. */
const days = (page: string, name: string) => [...page.matchAll(new RegExp(`>${name.replaceAll(".", "\\.")}<`, "g"))].map((hit) => page.slice(0, hit.index).match(/.*dateTime="(\d{4}-\d\d-\d\d)"/s)?.[1]);

test("a release has one day on the home page, its provider's pages and in the feeds", async () => {
  // 0.2.6 came out in February 2025, its changelog states no day, and the tracker saw the row today. 9.9.9 has two stated
  // days and a row without one.
  const first = ago(6), releases = [
    release("0.2.6", "claude_code_changelog", null),
    release("9.9.9", "npm_claude_code", first), release("9.9.9", "github_releases_claude_code", ago(1)), release("9.9.9", "claude_code_changelog", null),
  ];
  const news = (count: number) => Array.from({ length: count }, (_, i) => row({ source: "anthropic_news", title: `News ${i}`, publishedAt: ago(3 + i / 1000) }));
  const right = { "0.2.6": "2025-02-24", "9.9.9": day(first) };

  // A short list holds both. A long one may end between the two days of 9.9.9, and must not show it under the second.
  for (const [count, shown] of [[2, 1], [70, 0]]) {
    store([...releases, ...news(count!)]);
    for (const [name, page] of [["home", HomePage({ searchParams: Promise.resolve({}) })], ["provider", ProviderPage(props("claude"))], ["changelog", ChangelogPage(props("claude"))]] as const) {
      const text = await html(page);
      for (const [version, on] of Object.entries(right)) assert.deepEqual(days(text, `Claude Code ${version}`), Array(shown).fill(on), `${name}, ${count} news: ${version}`);
    }
    const ladder = await html(ReleasesPage(props("claude")));
    for (const [version, on] of Object.entries(right)) assert.equal(ladder.split(`<h2>${version}</h2>`)[1]?.match(/dateTime="(\d{4}-\d\d-\d\d)/)?.[1], on, version);
    for (const provider of [undefined, "claude"] as const) {
      const items = [...(await xml(provider)).matchAll(/<title>Claude Code ([\d.]+)<\/title>[\s\S]*?<pubDate>(.*?)<\/pubDate>/g)].map(([, version, date]) => `${version} ${day(new Date(date!))}`);
      assert.deepEqual(items, shown ? [`9.9.9 ${day(first)}`, "0.2.6 2025-02-24"] : []);
    }
  }
});

test("a release without a stated day stands under the first day it was seen, and is not called published on it", async () => {
  const seen = ago(35), releases = [row({ source: "claude_code_changelog", externalId: "99.0.1", title: "v99.0.1", detectedAt: seen }), row({ source: "github_releases_claude_code", externalId: "99.0.1", title: "v99.0.1", detectedAt: now })];
  for (const count of [2, 60]) {
    store([...releases, ...Array.from({ length: count }, (_, i) => row({ source: "anthropic_news", title: `News ${i}`, publishedAt: ago(3 + i / 1000) }))]);
    const shown = count === 2;
    for (const page of [HomePage({ searchParams: Promise.resolve({}) }), ProviderPage(props("claude"))]) {
      const text = await html(page);
      assert.deepEqual(days(text, "Claude Code 99.0.1"), shown ? [day(seen)] : []);
      assert.equal(text.includes("date not stated"), shown);
    }
    for (const provider of [undefined, "claude"]) assert.deepEqual([...(await xml(provider)).matchAll(/<title>Claude Code 99[\s\S]*?<pubDate>(.*?)<\/pubDate>/g)].map((hit) => day(new Date(hit[1]!))), shown ? [day(seen)] : []);
  }
  assert.deepEqual(days(await html(ChangelogPage(props("claude", { page: "2" }))), "Claude Code 99.0.1"), [day(seen)]);
});

test("each status page says how often its source is really checked", async () => {
  store([]);
  const minutes = { 1: 10, 2: 30, 3: 120 };
  for (const provider of PROVIDERS) {
    const { statusSource, statusMinutes } = getProviderMeta(provider);
    assert.equal(statusMinutes, minutes[SOURCE_REGISTRY.find(({ key }) => key === statusSource)!.tier], provider);
    assert.ok((await html(StatusPage(props(provider)))).includes(`Checked every ${statusMinutes} minutes`), provider);
  }
});

test("a feed that cannot be read says so and is not kept; one that can is", async () => {
  store([row({ source: "anthropic_news", title: "News", publishedAt: now })]);
  for (const provider of [undefined, "claude"]) {
    const response = await feed(provider);
    assert.deepEqual([response.status, response.headers.get("cache-control"), response.headers.get("content-type")], [200, "public, s-maxage=300, stale-while-revalidate=600", "application/rss+xml; charset=utf-8"]);
  }
  const fails = async () => { for (const provider of [undefined, "claude"]) { const response = await feed(provider); assert.deepEqual([response.status, response.headers.get("cache-control")], [503, "no-store"]); assert.doesNotMatch(await response.text(), /<rss/); } };
  database.read = async () => { throw new Error("unavailable"); };
  await fails();
  database.available = false;
  await fails();
  assert.equal((await feed("unknown")).status, 404);
});

test("a feed of the worst stored texts stays far below the response limit, and says where it cut one", async () => {
  const long = (start: string) => start + `"&🚀`.repeat(40_000);
  store(Array.from({ length: 60 }, (_, i) => row({ source: "anthropic_news", externalId: `news-${i}`, title: long("Title "), url: `https://example.com/${"&".repeat(200_000)}`, bodyMd: long("Body "), publishedAt: ago(i) })));
  const text = await xml();
  assert.equal(text.split("<item>").length, 51);
  assert.ok(Buffer.byteLength(text) < 3_000_000, String(Buffer.byteLength(text)));
  assert.equal(text.match(/…<\/(?:title|description)>/g)?.length, 100);
  assert.ok(!text.includes("\ufffd"));
  store([row({ source: "anthropic_news", title: "Short", bodyMd: "All of it.", publishedAt: now })]);
  assert.ok((await xml()).includes("<description>All of it.</description>"));
  // Characters XML does not allow are left out, such as the colour codes of a terminal and half an emoji.
  store([row({ source: "anthropic_news", title: "Red\u0000\u000b", bodyMd: "\u001b[31mRed\u001b[0m\ttab\nline 🚀\ud83d.\uffff", publishedAt: now })]);
  const plain = await xml();
  assert.ok(plain.includes("<title>Red</title>") && plain.includes("<description>[31mRed[0m tab line 🚀.</description>"));
  // Rows of one moment are cut in one order.
  assert.match(new PgDialect().sqlToQuery(eventRecencyDesc).sql, /desc, "events"\."id" desc$/);
});

test("a page behind the last one leads to the address of the last one, and every other page keeps its own", async () => {
  const many = (count: number, values: (i: number) => Partial<Event>) => Array.from({ length: count }, (_, i) => row(values(i)));
  store([
    ...many(100, (i) => ({ source: "anthropic_news", title: `News ${i}`, publishedAt: ago(i) })),
    ...many(20, (i) => ({ source: "npm_claude_code", externalId: `1.0.${i}`, title: `v1.0.${i}`, publishedAt: ago(i) })),
    ...many(20, (i) => ({ source: "npm_claude_code", externalId: `2.0.${i}-rc`, title: `v2.0.${i}-rc`, publishedAt: ago(i) })),
    ...many(60, (i) => ({ source: "anthropic_status", title: `Incident ${i}`, publishedAt: ago(i) })),
  ]);
  const lead = (page: Promise<unknown>) => page.then(() => null, (error: { digest?: string }) => error.digest?.match(/^NEXT_REDIRECT;[a-z]+;(.*);307;$/)?.[1] ?? error);
  for (const [name, Page, last, search] of [["changelog", ChangelogPage, 4, {}], ["releases", ReleasesPage, 2, {}], ["releases", ReleasesPage, 3, { pre: "1" }], ["status", StatusPage, 2, {}]] as const) {
    const plain = `/claude/${name}${"pre" in search ? "?pre=1" : ""}`, address = (page: number) => (page === 1 ? plain : `${plain}${plain.includes("?") ? "&" : "?"}page=${page}`);
    for (const page of [last + 1, 999_999]) assert.equal(await lead(Page(props("claude", { ...search, page: String(page) }))), address(last), `${name} ${page}`);
    for (const page of [1, last]) assert.equal(await lead(Page(props("claude", page === 1 ? search : { ...search, page: String(page) }))), null, `${name} ${page}`);
  }
  // Any other way to write a page leads to the one address of the page that it shows.
  for (const [page, shown] of [["0", 1], ["1", 1], ["-1", 1], ["", 1], ["1e9", 1], ["0002", 1], ["1000000", 1], [["2", "2"], 1]] as const) {
    for (const [name, Page] of [["changelog", ChangelogPage], ["releases", ReleasesPage], ["status", StatusPage]] as const) assert.equal(await lead(Page(props("claude", { page }))), pageHref(`/claude/${name}`, shown), `${name} ${page}`);
    assert.equal(await lead(ReleasesPage(props("claude", { page, pre: "1" }))), pageHref("/claude/releases?pre=1", shown));
  }
  assert.equal(await lead(ReleasesPage(props("claude", { page: "2", pre: "yes" }))), "/claude/releases?page=2");
  assert.equal(await lead(ReleasesPage(props("claude", { page: "2" }))), null);
  assert.equal(await lead(ReleasesPage(props("claude", { page: "2", pre: ["1", "1"] }))), "/claude/releases?pre=1&page=2", "a filter given twice is kept");
  // An empty list has one page, and a list that could not be read has no last one to lead to.
  store([]);
  for (const Page of [ChangelogPage, ReleasesPage, StatusPage]) assert.match(String(await lead(Page(props("openai", { page: "7" })))), /^\/openai\/(changelog|releases|status)$/);
  database.read = async () => { throw new Error("unavailable"); };
  for (const Page of [ChangelogPage, ReleasesPage, StatusPage]) assert.match(await html(Page(props("openai", { page: "7" }))), /temporarily unavailable|unavailable/i);
});

test("only a web address becomes a link, on the pages and in the feeds", async () => {
  const bad = ["data:text/plain,example", "javascript:alert(1)", " javascript:alert(1)", "JAVASCRIPT:alert(1)", "vbscript:x", "file:///etc/passwd", "//example.com/a", "/claude", "https:example.com", "https://example.com/a\nb", `https://example.com/${"a".repeat(1981)}`, ""];
  store([
    ...bad.map((url, i) => row({ source: "anthropic_news", title: `Bad ${i}`, url, publishedAt: ago(i / 100) })),
    release("1.0.0", "npm_claude_code", ago(1), { url: "data:text/html,release" }),
    row({ provider: "gemini", source: "gemini_news", title: "Gemini news", url: "data:text/html,news", publishedAt: now }),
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

  const links = [...(await xml()).matchAll(/<link>(.*?)<\/link>/g)].map((hit) => hit[1]);
  assert.ok(links.includes("https://example.com/good?a=1&amp;b=2"));
  assert.ok(links.includes("https://llm.raizhost.com/gemini/changelog"), "an entry without an address leads to its own provider");
  assert.ok(links.every((link) => /^https:\/\//.test(link!) && !link!.includes("example.com/a")), links.join(" "));
});

test("an entry of a feed says what it is about, once, and in plain words", async () => {
  const entries = (text: string) => [...text.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(([, item]) => (name: string) => item!.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`))?.[1] ?? null);
  const changelog = release("7.0.1", "claude_code_changelog", null, { bodyMd: "## What's changed\n\n- Fixed `--resume` with **long** sessions\n- Added a [new list](https://example.com/a) & more", url: "https://example.com/changelog" });
  const incident = (title: string, status: string) => row({ source: "anthropic_status", title, bodyMd: `_Impact: critical · Status: ${status}_\n\n- **investigating** (2026-12-07T09:00:00.000Z): We are looking into it.\n- **${status}** (2026-12-07T09:51:00.000Z): This incident has been resolved.`, publishedAt: ago(1), url: "https://example.com/incident" });
  store([
    release("7.0.1", "npm_claude_code", now, { url: "https://example.com/npm" }), changelog,
    incident("Errors on many requests", "resolved"),
    row({ source: "anthropic_status", externalId: "current", title: "All Systems Operational", publishedAt: now }),
  ]);
  const [first, second, ...more] = entries(await xml());
  assert.equal(more.length, 0, "one entry for a release with two sources, and none for how a lab stands right now");
  assert.equal(first!("title"), "Claude Code 7.0.1");
  assert.equal(first!("link"), "https://example.com/changelog", "it leads to the notes it shows");
  assert.match(first!("source")!, /, /);
  assert.equal(first!("description"), "Fixed --resume with long sessions&lt;br&gt;\nAdded a new list &amp;amp; more");
  assert.equal(second!("title"), "Claude incident: Errors on many requests");
  assert.match(second!("description")!, /^Resolved Dec 7 after 51 minutes\. Critical impact\./);

  // A source that lists the release later adds to the entry: a reader does not get it a second time.
  const guids = [];
  for (const later of [[], [release("7.0.1", "github_releases_claude_code", now, { bodyMd: "A longer text. ".repeat(20) })]]) {
    store([changelog, ...later]);
    guids.push(...entries(await xml()).map((entry) => entry("guid")));
  }
  assert.deepEqual(guids, Array(2).fill("https://llm.raizhost.com/e/claude_code_changelog/7.0.1"));
});

test("the list of pages names every page once, and is not given out without the models", async () => {
  store([]);
  const read = database.read;
  database.read = async (query: Query) => (query.table === "models" ? [{ id: "claude-test-9", name: "Claude Test 9", provider: "claude" }] : read(query));
  const response = await sitemap(), pages = [...(await response.text()).matchAll(/<loc>https:\/\/llm\.raizhost\.com(.*?)<\/loc>/g)].map((hit) => hit[1]!);
  assert.deepEqual([response.status, response.headers.get("content-type")], [200, "application/xml; charset=utf-8"]);
  assert.equal(new Set(pages).size, pages.length);
  for (const page of ["/", "/compare", "/history", "/claude", "/openai/releases", "/gemini/status"]) assert.ok(pages.includes(page), page);
  assert.ok(pages.some((page) => page.startsWith("/models/")) && pages.every((page) => /^\/[\w./-]*$/.test(page)), pages.join(" "));
  database.read = async () => { throw new Error("unavailable"); };
  const failed = await sitemap();
  assert.deepEqual([failed.status, failed.headers.get("cache-control")], [503, "no-store"]);
});

test("two test builds stay two entries, on the changelog and on the release ladder", async () => {
  const versions = ["1.2.3-rc-linux", "1.2.3-rc-win", "1.2.3-rc", "1.2.3-rc_a", "1.2.3--a", "1.2.3"];
  store(versions.flatMap((version) => [release(version, "npm_claude_code", ago(1)), release(version, "github_releases_claude_code", ago(1), { externalId: `anthropics/claude-code:v${version}+build.5`, title: `Release ${version}+build.5.` })]));
  const changelog = await html(ChangelogPage(props("claude")));
  assert.deepEqual([...changelog.matchAll(/>Claude Code (\d[^<]*)</g)].map((hit) => hit[1]).sort(), [...versions].sort());
  const ladder = await html(ReleasesPage(props("claude", { pre: "1" })));
  assert.deepEqual([...ladder.matchAll(/<h2>([^<]*)(?:<small>([^<]*)<\/small>)?<\/h2>/g)].map((hit) => hit[1]! + (hit[2] ?? "")).sort(), [...versions].sort());
});
