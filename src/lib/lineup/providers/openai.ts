// OpenAI: the lineup is the "Featured models" list of the models index, in the
// provider's order. Discovery reports only what the index and the full catalog
// state against a model (lifecycle or access wording, a special-purpose or
// deprecated category); general availability and type are confirmed from the
// model's own page and the deprecations page. Release dates come from the
// changelog, and every other field from the model's own page, one field at a
// time. Nothing here names a model, a family or a naming pattern.

import { MODEL_ID, cachedPrice } from "../rules";
import type { Confirmation, DetailContext, DiscoveredModel, DiscoveryResult, Evidence, FieldValues, Lifecycle, ProviderAdapter, WatchEntry } from "../types";

const HOST = "developers.openai.com";
const BASE = `https://${HOST}`;
const LINEUP = `${BASE}/api/docs/models.md`;
const CATALOG = `${BASE}/api/docs/models/all.md`;
const CHANGELOG = `${BASE}/api/docs/changelog.md`;
const DEPRECATIONS = `${BASE}/api/docs/deprecations.md`;
const FILE_INPUTS = `${BASE}/api/docs/guides/file-inputs.md`;
const MODEL_PAGE = /^\/api\/docs\/models\/([a-z0-9][a-z0-9._-]*?)(?:\.md)?$/;
const ALLOWED_PATHS = /^\/api\/docs\/(?:models(?:\/[a-z0-9][a-z0-9._-]*)?|changelog|deprecations|guides\/file-inputs)\.md$/;

// Structural anchors. If OpenAI renames one, discovery or the field that reads it
// fails with a named error instead of reading the wrong part of a page.
/** models.md: the provider's own current lineup, in its order. */
const FEATURED_HEADING = "Featured models";
/** changelog.md: the section that holds the dated entries, when the page has other sections too. */
const CHANGELOG_HEADING = "Changelog";
/**
 * all.md: category headings that have been reviewed, and what each states
 * about its members. A heading states only a negative (deprecated, or not a
 * general text model) or nothing; none states general availability. A featured
 * model filed under a heading not listed here, or not filed at all, is held
 * until a person reviews it, because the heading may mean a special-purpose
 * group.
 */
const CATALOG_GROUPS: Readonly<Record<string, Partial<Confirmation>>> = {
  "Flagship models": {},
  "More models": {},
  "Open-weight models": {},
  "Image": { modelClass: "other" },
  "Realtime & audio": { modelClass: "other" },
  "Embedding models": { modelClass: "other" },
  "Life sciences": { modelClass: "other" },
  "ChatGPT models": { modelClass: "other" },
  "Deprecated models": { lifecycle: "deprecated" },
};
/**
 * all.md marks a retired entry with one of these exact annotations at the start
 * of its own description: a reviewed value, so a statement. Any other wording
 * there leaves the entry undecided.
 */
const RETIRED_ANNOTATIONS = ["Deprecated.", "Shut down."];
const retiredAnnotation = (tagline: string) => RETIRED_ANNOTATIONS.some((a) => tagline === a || tagline.startsWith(`${a} `));
/**
 * Lifecycle and access vocabulary. In a listing's free text (a name or a
 * description) it states nothing certain, so the entry is held for a person
 * instead of being read as preview, deprecated or restricted.
 */
const LIFECYCLE_VOCABULARY = /\b(?:deprecated|legacy|retired|retiring|retirement|shut ?down|superseded|sunset|preview|experimental|beta|alpha|early access|limited (?:availability|access|preview|release)|restricted|approved|verified|eligible|partner.only|invite.only|by application|waitlist|trusted access)\b/i;
/**
 * A sentence that states a model's own status or access: a status after a
 * linking verb ("is currently in preview", "is available only to"), a release
 * form ("Released as a research preview"), or access tied to approval or to a
 * kind of organization. It counts only when its subject is the model (see
 * `aboutModel`): "Persistent reasoning is now in beta" and "Audio output is
 * limited to 30 minutes per request" are about a feature or a quantity, not
 * about access to the model. Confirmation, availability and access all use
 * this one pattern.
 */
const STATUS_STATEMENT = /\b(?:is|are|remains?|was|will be)\s+(?:currently\s+|now\s+|still\s+|only\s+)?(?:in\s+(?:an?\s+)?(?:public\s+|private\s+|limited\s+|early\s+|research\s+)?(?:preview|beta|alpha)\b|(?:an?\s+)?(?:research\s+|limited\s+)?preview\b|experimental\b|(?:being\s+)?(?:deprecated|retired|sunset)\b|scheduled\s+(?:for|to\s+be)\s+(?:retirement|deprecation|shutdown|retired|deprecated|shut\s*down)\b|shut\s*down\b|available\s+only\b|only\s+available\b|available\s+(?:in|as)\s+(?:an?\s+)?(?:public\s+|private\s+|limited\s+|early\s+|research\s+)?(?:preview|beta|alpha|early\s+access)\b|available\s+(?:only\s+)?(?:to|for)\s+(?:approved|verified|eligible|select|selected|trusted|allowlisted)\b|available\s+(?:only\s+)?to\s+(?:a\s+)?(?:small|limited|select|selected)\s+(?:group|number|set|list)\s+of\b|available\s+by\s+(?:application|invitation)\b|(?:limited|restricted)\s+to\s+(?:[^\s.;]+\s+){0,4}?(?:organizations|orgs|customers|partners|developers|users|accounts|teams|enterprises|members|businesses|companies|researchers|testers|participants|programs?)\b|not\s+(?:yet\s+)?(?:generally\s+)?available\b|invite.only\b|by\s+(?:invitation|application)\b|rolling\s+out\s+(?:gradually\s+)?to\s+(?:approved|verified|eligible|select|selected|trusted|allowlisted)\b)|\b(?:released|launched|offered|available)\s+(?:as|in)\s+(?:an?\s+)?(?:public\s+|private\s+|limited\s+|early\s+|research\s+)?(?:preview|beta|alpha)\b|\brequires?\s+(?:prior\s+)?(?:approval|(?:organization\s+)?verification)\b|\bmust\s+be\s+(?:verified|approved)\s+to\b|\bfor\s+(?:approved|verified|eligible|selected|trusted|allowlisted)\s+(?:organizations|customers|partners|developers|users|accounts)\b|\bwill\s+(?:be\s+)?(?:retire|retired|deprecate|deprecated|shut\s*down|sunset)\b/i;
/** Words that may open a status sentence before its subject. */
const LEAD_IN = /^(?:(?:currently|now|today|for now|at this time|as of [^,]{1,40})\s*,?\s*)?/i;
/**
 * Is a status sentence about the model itself? Its subject (the text before the
 * statement) is empty, "it", "this model", the model's name or ID alone, or
 * access to one of those, or the sentence is a requirement on the user that names the model after it ("must
 * be verified to use this model"). A restriction needs a limiting word (only,
 * limited to, restricted to, select, verified, approved, allowlisted, by
 * application or invitation) applied to who may use the model: launch copy
 * ("available to developers through the Responses API") and limits on a
 * quantity ("limited to 922,000 input tokens") are not restrictions.
 */
function aboutModel(sentence: string, name: string, id: string): boolean {
  const m = STATUS_STATEMENT.exec(sentence);
  if (!m) return false;
  const subject = sentence.slice(0, m.index).replace(LEAD_IN, "").replace(/[\s,:;]+$/, "").trim();
  // The subject is the model itself, or access to it; a feature of the model ("X's persistent
  // reasoning", "Ultrafast mode for X") is not, even though it contains the name.
  const model = subject.replace(/^(?:access to|using|use of)\s+/i, "").replace(/^`([^`]+)`$/, "$1");
  const isModel = !model || /^(?:it|this|this model|the model|this version)$/i.test(model) || model === name || model === id;
  // Only a requirement placed on the user ("must be verified to use this model") names the model after the statement.
  return isModel || (/^must\b/i.test(m[0]) && (/\b(?:this model|the model)\b/i.test(sentence) || (!!name && sentence.includes(name)) || sentence.includes(id)));
}
/** What may separate model IDs in a deprecations cell that lists only models. */
const ONLY_IDS = /^(?:[\s,;]|\band\b|\bor\b|<br\s*\/?>)*$/i;
/** A line that states a status as a label and value ("Status: Preview"). */
const STATUS_LINE = /^(Status|Availability|Lifecycle|Access)\s*:\s*(.{1,200})$/i;
/** Wording about what a model costs. */
const PRICE_TERM = /\$\s?\d|\b(?:prices?|priced|pricing|costs?|rates?|billed|billing|fees?|charged?)\b/i;
/** A calendar date. */
const CALENDAR_DATE = /\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4}\b|\b\d{4}-\d{2}-\d{2}\b|\b(?:on|from|starting|effective|beginning|after|until|through|by)\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2}(?:st|nd|rd|th)?\b|\b(?:in|from|after|by)\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{4}\b/i;
/** A date, or a word that ties a price to one. With a dollar amount outside the pricing table, a price change. */
const DATED = /\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4}\b|\b\d{4}-\d{2}-\d{2}\b|\b(?:starting|effective|beginning|until|through)\b/i;
/** Model pages: the bold label before " · " at the top. Only these labels have been reviewed. */
const GA_BANNERS = ["Latest"];
const PREVIEW_BANNER = /^(?:Preview|Beta|Alpha|Experimental|Research preview)$/i;
const DEPRECATED_BANNER = /^(?:Deprecated|Legacy|Retired|Shut down)$/i;
/** model pages: sections whose heading states lifecycle or access. */
const LIFECYCLE_SECTION = /^(?:Status|Availability|Access|Lifecycle|Deprecation)\b/i;

const fail = (message: string): never => { throw new Error(message); };
/** Typographic apostrophes as plain ones, so reviewed sentences match either. */
const straight = (text: string) => text.replace(/[‘’]/g, "'");
/** A short printable excerpt; reads at most the first few hundred characters, however long the line. */
const quote = (line: string) => line.slice(0, 400).trim().replace(/[^\x20-\x7E]/g, "?").slice(0, 80);
const escape = (s: string) => s.replace(/[.*+?^$(){}|[\]\\]/g, "\\$&");

/** The next "<name" that starts a tag (not "<names"), at or after `from`; -1 when none. */
function tagStart(lower: string, name: string, from: number): number {
  for (let i = lower.indexOf(name, from); i >= 0; i = lower.indexOf(name, i + 1)) if (!/[a-z0-9-]/.test(lower[i + name.length] ?? "")) return i;
  return -1;
}
/**
 * What a reader sees as content: comments, scripts, styles and fenced code
 * removed. A scan with indexOf, linear in the size of the document; an
 * unclosed block runs to the end.
 */
const readable = new Map<string, string>();
/** Every field reads the same few documents, so the last few results are kept. */
const content = (body: string): string => remember(readable, body, () => strip(body));
function strip(body: string): string {
  const lower = body.replace(/[A-Z]/g, (c) => c.toLowerCase()), parts: string[] = [];
  let i = 0, comment = -2, script = -2, style = -2;
  while (i < body.length) {
    if (comment !== -1 && comment < i) comment = lower.indexOf("<!--", i);
    if (script !== -1 && script < i) script = tagStart(lower, "<script", i);
    if (style !== -1 && style < i) style = tagStart(lower, "<style", i);
    const start = Math.min(...[comment, script, style].filter((n) => n >= 0));
    if (!Number.isFinite(start)) { parts.push(body.slice(i)); break; }
    parts.push(body.slice(i, start));
    const close = start === comment ? lower.indexOf("-->", start + 4) : lower.indexOf(start === script ? "</script" : "</style", start);
    const end = close < 0 ? -1 : start === comment ? close + 3 : lower.indexOf(">", close) + 1;
    i = end <= 0 ? body.length : end;
  }
  return withoutFences(parts.join(""));
}
const blank = (c: string | undefined) => c === " " || c === "\t";
/** Is `at` the first non-blank character of its line? Looks back over blanks only. */
function lineStartsAt(text: string, at: number): boolean {
  let i = at - 1;
  while (blank(text[i])) i--;
  return i < 0 || text[i] === "\n";
}
/** Fenced code blocks removed, scanning forward line by line with indexOf only. */
function withoutFences(text: string): string {
  const out: string[] = [];
  let pos = 0, search = 0;
  const next = (from: number) => { const b = text.indexOf("```", from), t = text.indexOf("~~~", from); return b < 0 ? t : t < 0 ? b : Math.min(b, t); };
  const lineEnd = (from: number) => { const n = text.indexOf("\n", from); return n < 0 ? text.length : n; };
  while (pos < text.length) {
    const open = next(search);
    if (open < 0) break;
    if (!lineStartsAt(text, open)) { search = lineEnd(open); continue; }
    out.push(text.slice(pos, text.lastIndexOf("\n", open) + 1));
    const marker = text[open];
    // The fence closes at the next line made only of that marker (and blanks).
    let close = lineEnd(open), found = -1;
    while (close < text.length) {
      const candidate = text.indexOf(marker.repeat(3), close);
      if (candidate < 0) break;
      const end = lineEnd(candidate);
      if (lineStartsAt(text, candidate) && !text.slice(candidate, end).replaceAll(marker, "").trim()) { found = end; break; }
      close = end;
    }
    pos = search = found < 0 ? text.length : found + 1;
  }
  out.push(text.slice(pos));
  return out.join("");
}
/** Level-2 sections by heading. */
function sections(body: string): { heading: string; text: string }[] {
  return body.split(/^## /m).slice(1).map((part) => { const end = part.indexOf("\n"); return { heading: (end < 0 ? part : part.slice(0, end)).trim(), text: end < 0 ? "" : part.slice(end + 1) }; });
}
function onlySection(body: string, heading: string, what: string): string {
  const found = sections(body).filter((s) => s.heading === heading);
  if (found.length !== 1) fail(`${what}: section "${heading}" ${found.length ? "is repeated" : "missing"}`);
  return found[0].text;
}
/**
 * A top-level list entry that links a model page: name, page slug and
 * description. Accepts the link forms the provider uses: relative or absolute,
 * with or without ".md", plain or bold.
 */
function listEntry(line: string): { name: string; slug: string; tagline: string } | null {
  const m = line.match(/^- (?:\*\*)?\[([^\]\n]{1,300})\]\(([^)\s]{1,500})\)(?:\*\*)?(?::(?:\*\*)?[ \t]*(.*))?$/);
  if (!m) return null;
  let url: URL;
  try { url = new URL(m[2], BASE); } catch { return null; }
  const slug = url.origin === BASE && !url.search && !url.hash ? url.pathname.match(MODEL_PAGE)?.[1] : undefined;
  const name = m[1].replace(/^\*+|\*+$/g, "").trim();
  return slug && name ? { name, slug, tagline: (m[3] ?? "").trim() } : null;
}
function count(raw: string): number {
  const m = raw.trim().match(/^(\d{1,3}(?:,\d{3})*|\d+)(?:\.(\d+))?([KM])?$/);
  if (!m || (m[2] && !m[3])) return fail(`Unrecognized token count: ${quote(raw)}`);
  return Math.round(Number(`${m[1].replaceAll(",", "")}.${m[2] ?? 0}`) * (m[3] === "K" ? 1e3 : m[3] === "M" ? 1e6 : 1));
}
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** A month name or abbreviation, a day and a year as YYYY-MM-DD; null when that is not a real date. */
function isoDay(month: string, day: string, year: string): string | null {
  const index = MONTHS.indexOf(month.slice(0, 3));
  if (index < 0) return null;
  const date = new Date(Date.UTC(Number(year), index, Number(day)));
  return date.getUTCDate() === Number(day) && date.getUTCMonth() === index ? date.toISOString().slice(0, 10) : null;
}

// ---- Discovery ---------------------------------------------------------------

type Membership = { heading: string; tagline: string };
/** The categories each catalog entry is filed under. */
function catalogGroups(body: string): Map<string, Membership[]> {
  const groups = new Map<string, Membership[]>();
  for (const { heading, text } of sections(content(body))) {
    for (const line of text.split("\n")) {
      const entry = line.startsWith("- ") ? listEntry(line) : null;
      if (!entry) continue;
      const filed = groups.get(entry.slug);
      if (filed) filed.push({ heading, tagline: entry.tagline }); else groups.set(entry.slug, [{ heading, tagline: entry.tagline }]);
    }
  }
  if (!groups.size) fail("Model catalog lists no models");
  return groups;
}
/**
 * What the lineup entry and its catalog entries state against the model. Only
 * structured signals are statements: a reviewed catalog heading and the
 * catalog's "Deprecated." annotation. Never "ga" or "chat". Anything the code
 * cannot settle (lifecycle words in free text, an unreviewed heading, no
 * catalog entry) leaves the model undecided, so it is held, never dropped.
 */
function listedStatus(name: string, tagline: string, groups: Membership[]): Confirmation & { undecided?: string } {
  const filed = filing(groups);
  const words = LIFECYCLE_VOCABULARY.test(name) ? name : LIFECYCLE_VOCABULARY.test(tagline) ? tagline : filed.words;
  const undecided = filed.undecided ?? (words !== undefined ? `Lifecycle or access wording in its listing: "${quote(words)}"` : undefined);
  if (filed.disagree) return { lifecycle: "unknown", modelClass: "unknown", undecided: filed.disagree };
  return { lifecycle: filed.deprecated ? "deprecated" : "unknown", modelClass: filed.other ? "other" : "unknown", ...(undecided ? { undecided } : {}) };
}
/** What a model's catalog filings state, read once per model however often it is listed. */
interface Filing { deprecated: boolean; other: boolean; undecided?: string; disagree?: string; words?: string }
const filings = new WeakMap<Membership[], Filing>();
function filing(groups: Membership[]): Filing {
  const known = filings.get(groups);
  if (known) return known;
  const unreviewed = groups.find((g) => !groupVerdict(g.heading));
  // Filed under headings that disagree (a text group and a special-purpose or deprecated one):
  // the catalog states both, so it settles nothing.
  const verdicts = new Set(groups.map((g) => JSON.stringify(groupVerdict(g.heading))));
  const result: Filing = {
    deprecated: groups.some((g) => groupVerdict(g.heading)?.lifecycle === "deprecated" || retiredAnnotation(g.tagline)),
    other: groups.some((g) => groupVerdict(g.heading)?.modelClass === "other"),
    undecided: !groups.length ? "Not listed in the model catalog" : unreviewed ? `Filed under a catalog heading not yet reviewed: "${quote(unreviewed.heading)}"` : undefined,
    disagree: !unreviewed && verdicts.size > 1 ? `Filed under catalog headings that disagree: "${quote([...new Set(groups.map((g) => g.heading))].join(", "))}"` : undefined,
    words: groups.find((g) => LIFECYCLE_VOCABULARY.test(g.tagline))?.tagline,
  };
  filings.set(groups, result);
  return result;
}
/**
 * Release dates from the changelog: the date of the earliest "Feature" entry
 * whose tag line names the model ID and whose text links the model's page.
 * When that entry sits under a date heading that cannot be read, no date.
 *
 * Two layouts are read. The changelog is a section of a page that opens with
 * "What's new" (months at level 3, days at level 4), and only that section
 * counts; or, as it was before 2026-12-21, it is the whole page, one level up.
 */
export function releaseDates(body: string, ids: readonly string[]): Map<string, string | null> {
  const found = new Map<string, string | null>();
  const text = content(body), named = sections(text).filter((s) => s.heading === CHANGELOG_HEADING);
  if (named.length > 1) fail(`Changelog page: section "${CHANGELOG_HEADING}" is repeated`);
  const log = named[0]?.text ?? text;
  const [monthMark, dayMark] = named.length ? ["### ", "#### "] : ["## ", "### "];
  let month: { name: string; year: string } | null = null, day: string | null = null, entry: string[] | null = null;
  const close = () => {
    if (!entry) return;
    const [tag = "", ...rest] = entry.filter((l) => l.trim());
    entry = null;
    if (!/^Feature(?: ·|$)/.test(tag)) return;
    const tagged = tag.split(" · ").filter((t) => t.startsWith("Model: ")).map((t) => t.slice(7).trim());
    for (const id of ids) {
      const linked = new RegExp(`\\]\\((?:https://${escape(HOST)})?/api/docs/models/${escape(id)}(?:\\.md)?\\)`);
      // Entries run newest first, so every later match is an earlier date.
      if (tagged.includes(id) && linked.test(rest.join("\n"))) found.set(id, month && day ? isoDay(month.name, day, month.year) : null);
    }
  };
  for (const line of log.split("\n")) {
    if (line.startsWith(monthMark)) { close(); const m = line.slice(monthMark.length).match(/^([A-Z][a-z]+), (\d{4})\s*$/); month = m && MONTHS.includes(m[1].slice(0, 3)) ? { name: m[1], year: m[2] } : null; day = null; continue; }
    if (line.startsWith(dayMark)) { close(); const d = line.slice(dayMark.length).match(/^([A-Z][a-z]{2}) (\d{1,2})\s*$/); day = d && month && d[1] === month.name.slice(0, 3) ? d[2] : null; entry = []; continue; }
    entry?.push(line);
  }
  close();
  return found;
}

/** Links to a model page in a line of the lineup section: relative or on the official host, with or without ".md". */
const PAGE_LINK = /(https?:\/\/[^\s/()\[\]<>"']{1,100})?(\/api\/docs\/models\/[a-z0-9][a-z0-9._-]{0,99})(?![a-z0-9._-])/gi;
/** A model's page, in the one form used for both lineup entries and watch entries. */
const pageUrl = (slug: string) => `${BASE}/api/docs/models/${slug}.md`;
function linkedSlugs(line: string): string[] {
  if (!line.includes("/api/docs/models/")) return [];
  const slugs = new Set<string>();
  for (const m of line.matchAll(PAGE_LINK)) {
    if (m[1] && m[1].toLowerCase() !== BASE) continue;
    const slug = m[2].match(MODEL_PAGE)?.[1];
    if (slug && `${BASE}${m[2]}` !== CATALOG && `${BASE}${m[2]}.md` !== CATALOG) slugs.add(slug);
  }
  return [...slugs];
}

function discover(doc: (url: string) => string | null, seenAt: string): DiscoveryResult {
  const lineup = doc(LINEUP) ?? fail("Lineup document missing");
  const catalog = catalogGroups(doc(CATALOG) ?? fail("Model catalog missing"));
  // Only the featured section is the lineup: links in the page's introduction or other sections are prose, not entries.
  const featured = onlySection(content(lineup), FEATURED_HEADING, "Lineup document");
  const models: DiscoveredModel[] = [], watch: WatchEntry[] = [];
  const evidence = (): Evidence[] => [{ kind: "docs-lineup", url: LINEUP, seenAt }];
  // Every model-page link in the section that does not become an entry, in document order.
  const stray: { slug: string; line: string; position: number }[] = [];
  let position = 0;
  for (const line of featured.split("\n")) {
    const entry = line.startsWith("- ") ? listEntry(line) : null;
    const links = linkedSlugs(line);
    if (entry) {
      // An ID the rules cannot accept is still returned, so it is held rather than lost.
      models.push({
        id: entry.slug.slice(0, 120), name: entry.name, tagline: entry.tagline || null, url: pageUrl(entry.slug),
        position: position++, ...listedStatus(entry.name, entry.tagline, catalog.get(entry.slug) ?? []), releasedOn: null, evidence: evidence(),
      });
      for (const slug of links) if (slug !== entry.slug) stray.push({ slug, line, position: position++ });
    } else if (links.length) {
      for (const slug of links) stray.push({ slug, line, position: position++ });
    } else if (line.startsWith("- ")) {
      watch.push({ id: "(no model link)", name: null, evidence: evidence(), reason: `Unrecognized featured entry: ${quote(line)}`, position: position++ });
    }
  }
  // Nothing in the featured section vanishes: a link that did not become an entry (prose above
  // the list, another bullet style, an unreadable entry) is reported with its position and held.
  const listed = new Set(models.map((m) => m.id));
  for (const s of stray) {
    if (listed.has(s.slug)) continue;
    listed.add(s.slug);
    watch.push({ id: s.slug.slice(0, 100), name: null, url: pageUrl(s.slug), evidence: evidence(), reason: `Unrecognized featured entry: ${quote(s.line)}`, position: s.position });
  }
  watch.sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
  if (!models.length) fail("Lineup document lists no featured models");
  // Release dates are read during enrichment, so discovery fetches only two documents.
  return { models, watch };
}

// ---- Model page --------------------------------------------------------------

interface Page { intro: string; details: string; detailLines: string[]; all: { heading: string; text: string }[]; sentences?: string[]; claims?: Map<string, Claims> }
/** Parsed model pages, by body: every field and the confirmation read the same page. */
const pages = new Map<string, Page | string>();
function remember<T>(cache: Map<string, T>, key: string, make: () => T): T {
  const known = cache.get(key);
  if (known !== undefined) return known;
  const made = make();
  if (cache.size >= 6) cache.delete(cache.keys().next().value!);
  cache.set(key, made);
  return made;
}
function page(ctx: DetailContext): Page {
  const parsed = remember(pages, ctx.doc(ctx.model.url), () => {
    const body = content(ctx.doc(ctx.model.url)), all = sections(body);
    const details = all.filter((s) => s.heading === "Model details");
    if (details.length !== 1) return `Model page: section "Model details" ${details.length ? "is repeated" : "missing"}`;
    const start = body.search(/^## /m);
    // Only list items can be details; other lines are never matched.
    const detailLines = details[0].text.split("\n").map((l) => l.trim()).filter((l) => l.startsWith("- "));
    return { intro: start < 0 ? body : body.slice(0, start), details: details[0].text, detailLines, all };
  });
  return typeof parsed === "string" ? fail(parsed) : parsed;
}
/** The one line of the model-details list that matches. */
function detail(p: Page, pattern: RegExp, what: string): string {
  const found = p.detailLines.map((l) => l.match(pattern)).filter((m): m is RegExpMatchArray => !!m);
  if (found.length !== 1) fail(found.length ? `${what} is stated twice` : `${what} not found in model details`);
  return found[0][1];
}
/** Sentences of the description, the details and any lifecycle or access section. */
function statements(p: Page): string[] {
  if (p.sentences) return p.sentences;
  const lifecycle = p.all.filter((s) => LIFECYCLE_SECTION.test(s.heading)).map((s) => `${s.heading}: ${s.text}`);
  // Paragraph lines are joined first so a wrapped sentence is read whole.
  p.sentences = [p.intro, p.details, ...lifecycle].join("\n").replace(/\*\*|__/g, "").replace(/([^\n])\n(?=[^\n\s>|*-])/g, "$1 ").split(/\n+|(?<=[.!?])\s+/)
    .map((s) => s.replace(/^[\s>|*-]+/, "").trim()).filter(Boolean);
  return p.sentences;
}

const MODALITY_WORDS: Record<string, FieldValues["inputs"][number]> = { text: "text", image: "image", images: "image", audio: "audio", video: "video" };
function modalities(raw: string, label: string): FieldValues["inputs"] {
  const parts = raw.split(/,|\band\b/).map((p) => p.trim().toLowerCase()).filter(Boolean);
  const list = parts.map((p) => MODALITY_WORDS[p]);
  if (!parts.length || list.some((m) => !m)) fail(`Unrecognized ${label} modality list: ${quote(raw)}`);
  return [...new Set(list)];
}

/**
 * The file-inputs guide's reviewed statement of which models receive PDF input:
 * the API accepts PDF files and sends their text and page images to models that
 * accept image inputs. (Its other sentence, that PDF parsing "requires" such a
 * model, states a requirement, not support, and is not used.)
 */
const PDF_SUPPORT = "- For **PDF files**, the API extracts both text and page images and sends both to models that accept image inputs.";
/** Does `text` contain `line` as a whole line (blanks around it allowed)? */
function statesLine(text: string, line: string): boolean {
  for (let at = text.indexOf(line); at >= 0; at = text.indexOf(line, at + 1)) {
    const end = text.indexOf("\n", at + line.length);
    if (lineStartsAt(text, at) && !text.slice(at + line.length, end < 0 ? text.length : end).trim()) return true;
  }
  return false;
}
/** Endpoints the guide says accept PDF files. */
const PDF_ENDPOINTS = ["Responses", "Chat Completions"];

/** Endpoints the model page marks "Supported", from its one endpoints table. */
function endpoints(p: Page): string[] {
  const found = p.all.filter((s) => s.heading === "Endpoints");
  if (found.length !== 1) fail(found.length ? "Endpoints table is repeated" : "Endpoints table missing");
  const supported: string[] = [];
  for (const line of found[0].text.split("\n").map((l) => l.trim()).filter((l) => l.startsWith("|"))) {
    if (line === "| Endpoint | Route | Support |" || /^\|(?: *-+:? *\|){3}$/.test(line)) continue;
    const row = line.match(/^\| ([A-Za-z][A-Za-z ()-]{0,60}) \| `[^`|]{1,200}` \| (Supported|Not supported) \|$/) ?? fail(`Unrecognized endpoint row: ${quote(line)}`);
    if (row[2] === "Supported") supported.push(row[1].trim());
  }
  return supported;
}

// ---- Pricing -----------------------------------------------------------------

/** Reviewed introductions of a model page's pricing section. */
const PRICING_INTROS = [
  "Prices are per 1M tokens. See the [pricing page](/api/docs/pricing) for processing tiers and billing details.",
  "Pricing is based on the number of tokens used, or other metrics based on the model type. For tool-specific models, like search and computer use, there's a fee per tool call. See details in the [pricing page](/api/docs/pricing).",
];
const PRICE_ROW = /^\| (Input|Cached input|Cache writes|Output) \| \$(\d+(?:\.\d+)?) \| 1M tokens \|$/;
/** The price of text read again. The only row that may be missing, unreadable or repeated: the other prices stand without it. */
const CACHED_ROW = /^\| Cached input \|/;
const TIERS = ["Batch", "Flex", "Fast mode", "Ultrafast"] as const;
type Tier = (typeof TIERS)[number];
type LongContext = NonNullable<FieldValues["pricing"]["longContext"]>;
interface Note { pattern: RegExp; tiers?: Tier[]; cachedShare?: (m: RegExpMatchArray) => number; long?: (m: RegExpMatchArray) => LongContext; says?: (m: RegExpMatchArray) => string }
/**
 * Every note under the text-token table must match one of these reviewed
 * sentences. Any other note may change what the standard rate means, so it
 * fails the pricing field and names the line; nothing is approximated.
 */
const PRICING_NOTES: Note[] = [
  // Long context, stated as multipliers: stored as multipliers.
  { pattern: /^- Prompts with more than ([\d,.]+[KM]?) input tokens are priced at ([\d.]+)x input and cache rates and ([\d.]+)x output for the full request\.$/, long: (m) => ({ above: count(m[1]), inputMultiplier: Number(m[2]), outputMultiplier: Number(m[3]), cachedInputMultiplier: Number(m[2]) }) },
  { pattern: /^- For requests with more than ([\d,.]+[KM]?) input tokens, input and cache rates double and output costs ([\d.]+) times the short-context rate for the full request\.$/, long: (m) => ({ above: count(m[1]), inputMultiplier: 2, outputMultiplier: Number(m[2]), cachedInputMultiplier: 2 }) },
  // Long context, stated in dollars: stored as dollars.
  { pattern: /^- Above ([\d,]+) input tokens, long-context rates apply to the entire request\. Standard input costs \$(\d+(?:\.\d+)?), cached input costs \$(\d+(?:\.\d+)?), and output costs \$(\d+(?:\.\d+)?) per million tokens\. Cache writes cost \$[\d.]+ for \d+ minutes or \$[\d.]+ for \d+ hours per million tokens\.$/, long: (m) => ({ above: count(m[1]), input: Number(m[2]), output: Number(m[4]), ...cachedPrice(Number(m[3]), Number(m[2])) }) },
  // Processing tiers, each priced apart from Standard.
  { pattern: /^- Batch and Flex are priced at [\d.]+% of Standard rates\. Fast mode is priced at [\d.]+x the applicable rates\.$/, tiers: ["Batch", "Flex", "Fast mode"] },
  { pattern: /^- Batch costs (?:[\d.]+% of Standard rates|half the Standard rate)\. Fast mode costs (?:twice|[\d.]+ times) the Standard rate for the same context length\.$/, tiers: ["Batch", "Fast mode"] },
  { pattern: /^- Batch and Flex prices are [\d.]+% lower than Standard\.$/, tiers: ["Batch", "Flex"] },
  { pattern: /^- Fast mode prices are [\d.]+x Standard\.$/, tiers: ["Fast mode"] },
  { pattern: /^- Ultrafast costs [\d.]+ times the Standard rate through [A-Z][a-z]+ \d{1,2}, \d{4}, and [\d.]+ times the Standard rate starting [A-Z][a-z]+ \d{1,2}, \d{4} \(Pacific time\)\.$/, tiers: ["Ultrafast"] },
  // Caching.
  { pattern: /^- Cache writes are billed at [\d.]+x the uncached input token rate\.$/ },
  { pattern: /^- The cache write price (?:is for|covers) \d+ minutes of retention\. A \d+-hour cache write costs \$[\d.]+ per million tokens for short-context requests at Standard pricing\.$/ },
  { pattern: /^- Cached input tokens are priced at ([\d.]+)% of the uncached input token rate\.$/, cachedShare: (m) => Number(m[1]) / 100 },
  { pattern: /^- Cache-write prices shown use \d+-minute retention\. Standard cache writes cost \$[\d.]+ per million tokens for \d+-minute retention and \$[\d.]+ for \d+-hour retention, before long-context adjustments\.$/ },
  // Regional processing: an opt-in premium. Repeated in the note as stated.
  { pattern: /^- Regional processing adds a (\d+(?:\.\d+)?)% premium where available\.(?: EU data residency is available with [A-Z][A-Za-z]*(?:, [A-Z][A-Za-z]*)*,? and [A-Z][A-Za-z]* processing\.)?$/, says: (m) => `Regional processing adds a ${m[1]}% premium where available.` },
];

function pricing(ctx: DetailContext): { value: FieldValues["pricing"]; sourceUrl: string } {
  const p = page(ctx);
  const found = p.all.filter((s) => s.heading === "Pricing");
  if (found.length !== 1) fail(found.length ? "Pricing section is repeated" : "Pricing section missing");
  // A price tied to a date anywhere else on the page is a price change the table does not show,
  // with or without an amount ("prices increase by 25% on January 1, 2027").
  for (const text of [p.intro, ...p.all.filter((s) => s.heading !== "Pricing").map((s) => s.text)]) {
    for (const line of text.split("\n")) {
      if (!PRICE_TERM.test(line)) continue;
      const dated = line.split(/(?<=[.!?])\s+/).find((s) => PRICE_TERM.test(s) && (CALENDAR_DATE.test(s) || (/\$\s?\d/.test(s) && DATED.test(s))));
      if (dated) fail(`Price change stated outside the pricing table: ${quote(dated)}`);
    }
  }
  const [intro, ...subsections] = found[0].text.split(/^### /m);
  const introText = straight(intro).replace(/\s+/g, " ").trim();
  if (introText && !PRICING_INTROS.includes(introText)) fail(`Unrecognized pricing introduction: ${quote(introText)}`);
  // The notes follow the table, under it or in a subsection of their own.
  const tables: string[][] = [], notes: string[][] = [];
  for (const sub of subsections) {
    const end = sub.indexOf("\n"), title = (end < 0 ? sub : sub.slice(0, end)).trim();
    if (title !== "Text tokens" && title !== "Pricing notes") fail(`Unrecognized pricing subsection: ${quote(title)}`);
    (title === "Text tokens" ? tables : notes).push(end < 0 ? [] : sub.slice(end + 1).split("\n").map((l) => l.trim()).filter(Boolean));
  }
  if (tables.length !== 1) fail(tables.length ? "Text-token pricing is repeated" : "Text-token pricing missing");
  if (notes.length > 1) fail("Pricing notes are repeated");
  // The one reviewed sentence above the table; naming another model, or another rate, fails as a note.
  const caption = `Standard rates for \`${ctx.model.id}\` (short context).`;
  const captioned = tables[0][0] === caption;
  if (captioned) tables[0].shift();
  const rates = new Map<string, number>(), tiers = new Set<Tier>(), stated: string[] = [];
  const cachedRows: string[] = [], cachedShares: number[] = [];
  let longContext: LongContext | undefined;
  // A table row counts only under "Text tokens"; anywhere else it is read as a note, and fails.
  const read = (line: string, priced: boolean) => {
    if (priced && line.startsWith("|")) {
      if (line === "| Metric | Price | Unit |" || /^\|(?: *-+:? *\|){3}$/.test(line)) return;
      if (CACHED_ROW.test(line)) { cachedRows.push(line); return; }
      const row = line.match(PRICE_ROW) ?? fail(`Unrecognized pricing row: ${quote(line)}`);
      if (rates.has(row[1])) fail(`Price for ${row[1]} is ambiguous`);
      rates.set(row[1], Number(row[2]));
      return;
    }
    let match: RegExpMatchArray | null = null;
    const note = PRICING_NOTES.find((n) => (match = line.match(n.pattern))) ?? fail(`Unrecognized pricing note: ${quote(line)}`);
    const m = match as unknown as RegExpMatchArray;
    if (note.long) { if (longContext) fail("Conflicting long-context prices"); longContext = note.long(m); }
    for (const tier of note.tiers ?? []) tiers.add(tier);
    if (note.says) stated.push(note.says(m));
    if (note.cachedShare) cachedShares.push(note.cachedShare(m));
  };
  for (const line of tables[0]) read(line, true);
  for (const line of notes[0] ?? []) read(line, false);
  // "Short context" says that a long-context rate exists: without it the price is half read.
  if (captioned && !longContext) fail("Short-context rates are stated without a long-context rate");
  const input = rates.get("Input") ?? fail("Standard input price missing");
  const output = rates.get("Output") ?? fail("Standard output price missing");
  // One readable row, and no sentence that states another share of the input price: otherwise it is not stated.
  const cached = cachedRows.length === 1 ? Number(cachedRows[0].match(PRICE_ROW)?.[2] ?? NaN) : NaN;
  const { cachedInput } = cachedShares.every((share) => Math.abs(cached - input * share) < 1e-9) ? cachedPrice(cached, input) : {};
  const separate = ["Caching", ...TIERS.filter((t) => tiers.has(t))];
  const priced = separate.length > 1 ? `${separate.slice(0, -1).join(", ")} and ${separate.at(-1)} have` : "Caching has";
  const note = [`Standard text-token rates. ${priced} separate rates, as do tools.`, ...stated].join(" ");
  return { value: { input, output, ...(cachedInput !== undefined && { cachedInput }), changes: [], ...(longContext ? { longContext } : {}), note }, sourceUrl: ctx.model.url };
}

// ---- Availability ------------------------------------------------------------

// The deprecations page defines "Active" and says where a retiring model is
// listed. If either sentence changes, availability is not decided from the page.
const ACTIVE_DEFINITION = "- **Active.** You can use the model through the API. OpenAI hasn't announced its retirement.";
// The lookup sentence is kept whole, with both links and its full stop: it says what the
// code below does (a retiring model's exact ID is in an "Affected model" column of the
// upcoming or the past table). OpenAI reworded it on 2026-12-12; the earlier wording named
// only the upcoming table and is no longer accepted.
const LOOKUP_RULE = "In [Upcoming deprecations](#upcoming-deprecations) and [Past deprecations](#past-deprecations), look for the exact model ID from your request in the **Affected model** column.";
const PAST_HEADING = "Past deprecations";
const UPCOMING_HEADING = "Upcoming deprecations";

interface Table { section: string; header: string[]; rows: string[][] }
/** Every Markdown table of a page, with the section it sits in. */
const parsedTables = new Map<string, Table[]>();
function tables(body: string): Table[] { return remember(parsedTables, body, () => readTables(body)); }
function readTables(body: string): Table[] {
  const out: Table[] = [];
  for (const { heading, text } of sections(body)) {
    let current: Table | null = null;
    for (const raw of text.split("\n")) {
      const line = raw.trim();
      if (!line.startsWith("|")) { current = null; continue; }
      const cells = line.replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
      if (!current) { current = { section: heading, header: cells, rows: [] }; out.push(current); continue; }
      if (!cells.every((c) => /^:?-+:?$/.test(c))) current.rows.push(cells);
    }
  }
  return out;
}

/**
 * What the page says about the model's own status or access. Only the status
 * field, the one banner label under the title, returns a status. Everything
 * else can only leave it undecided (held), quoting the text: a sentence or a
 * label line that states a status or access restriction, whoever it names, and
 * lifecycle words in the title or banner line.
 */
interface Claims { banner: string | null; banners: number; stated?: { lifecycle: Lifecycle; text: string }; held?: string }
function claims(p: Page, model: Pick<DiscoveredModel, "id" | "name">): Claims {
  const key = `${model.id}\n${model.name}`, cached = p.claims?.get(key);
  if (cached) return cached;
  const head = p.intro.split("\n").map((l) => l.trim()).filter((l) => l.startsWith("# ") || l.startsWith("**"));
  const banners = head.map((l) => l.match(/^\*\*([^*]{1,60})\*\*(?:\s+·\s+(.{0,300}))?$/)).filter((m): m is RegExpMatchArray => !!m);
  const banner = banners.length === 1 ? banners[0][1].trim() : null;
  const result: Claims = { banner, banners: banners.length };
  if (banner && PREVIEW_BANNER.test(banner)) result.stated = { lifecycle: "preview", text: `Banner: ${banner}` };
  else if (banner && DEPRECATED_BANNER.test(banner)) result.stated = { lifecycle: "deprecated", text: `Banner: ${banner}` };
  for (const sentence of statements(p)) {
    if (result.stated || result.held) break;
    // A "Status:" style line is not the status field (that is the banner): it can only hold.
    if (STATUS_LINE.test(sentence)) result.held = `Model page states its status or access as: "${quote(sentence)}"`;
    else if (aboutModel(sentence, model.name, model.id)) result.held = `Model page states its own status or access: "${quote(sentence)}"`;
  }
  // The title and the banner are labels, not prose: any lifecycle word there is unsettled.
  const label = head.find((l) => LIFECYCLE_VOCABULARY.test(l));
  if (!result.stated && !result.held && label) result.held = `Lifecycle or access wording in the page title or banner: "${quote(label)}"`;
  (p.claims ??= new Map()).set(key, result);
  return result;
}

/** What the model's own page and the deprecations page state about its availability. */
interface PageStatus { lifecycle: Lifecycle; retiresOn: string | null; reason: string; certain: boolean }
function pageStatus(ctx: DetailContext): PageStatus {
  const said = claims(page(ctx), ctx.model);
  const body = straight(content(ctx.doc(DEPRECATIONS)));
  let retiresOn: string | null = null, listed = false;
  for (const table of tables(body)) {
    const column = table.header.findIndex((h) => /^Affected model\b/.test(h)), statusColumn = table.header.indexOf("Status");
    if (column < 0) continue;
    for (const row of table.rows) {
      const cell = row[column] ?? "";
      if (![...cell.matchAll(/`([^`]+)`/g)].some((m) => m[1] === ctx.model.id)) continue;
      // The column is "Affected model or feature": a row is the model's own retirement only when
      // its cell holds nothing but model IDs. Any other words make it a feature retirement that
      // names the model, which is not a statement about the model itself.
      if (!ONLY_IDS.test(cell.replace(/`[^`]+`/g, ""))) return { lifecycle: "unknown", retiresOn: null, reason: `Deprecations page names this model in a retirement that is not only of models: "${quote(cell)}"`, certain: false };
      listed = true;
      const status = table.section === UPCOMING_HEADING ? row[statusColumn] ?? "" : "Deprecated";
      if (status !== "Deprecated") return { lifecycle: "unknown", retiresOn: null, reason: `Unrecognized deprecation status: ${quote(status)}`, certain: false };
      const date = table.header[0] === "Shutdown date" ? row[0].match(/^\*\*([A-Z][a-z]{2}) (\d{1,2}), (\d{4})\*\*$/) : null;
      const day = date && isoDay(date[1], date[2], date[3]);
      if (!day) return { lifecycle: "deprecated", retiresOn: null, reason: `Unrecognized shutdown date: ${quote(row[0])}`, certain: false };
      if (retiresOn && retiresOn !== day) return { lifecycle: "deprecated", retiresOn: null, reason: "Deprecations page lists two shutdown dates for this model", certain: false };
      retiresOn = day;
    }
  }
  if (listed) return { lifecycle: "deprecated", retiresOn, reason: "Listed on the deprecations page", certain: true };
  // A structured negative on the page wins over any positive label.
  if (said.stated) return { lifecycle: said.stated.lifecycle, retiresOn: null, reason: `Model page states it: ${quote(said.stated.text)}`, certain: true };
  if (said.held) return { lifecycle: "unknown", retiresOn: null, reason: said.held, certain: false };
  if (!body.includes(ACTIVE_DEFINITION) || !body.includes(LOOKUP_RULE)) return { lifecycle: "unknown", retiresOn: null, reason: "Deprecations page no longer defines the Active state as reviewed", certain: false };
  const named = (section: string) => tables(body).some((t) => t.section === section && t.header.some((h) => /^Affected model\b/.test(h)));
  if (!named(UPCOMING_HEADING) || !named(PAST_HEADING)) return { lifecycle: "unknown", retiresOn: null, reason: "Deprecations page no longer has both tables of affected models", certain: false };
  if (!said.banner) return { lifecycle: "unknown", retiresOn: null, reason: said.banners ? "Model page has more than one status banner" : "Model page states no status banner", certain: false };
  if (!GA_BANNERS.includes(said.banner)) return { lifecycle: "unknown", retiresOn: null, reason: `Unreviewed model page banner: ${quote(said.banner)}`, certain: false };
  // A reviewed current-model banner, no status or access statement, and not on the
  // deprecations page, which defines "Active" as exactly that absence.
  return { lifecycle: "ga", retiresOn: null, reason: "", certain: true };
}

function availability(ctx: DetailContext): { value: FieldValues["availability"]; sourceUrl: string; alsoFrom: string[] } {
  const stated = pageStatus(ctx);
  if (!stated.certain || stated.lifecycle === "unknown") return fail(stated.reason);
  const dates = releaseDates(ctx.doc(CHANGELOG), [ctx.model.id]);
  if (!dates.has(ctx.model.id)) fail("No release entry for this model in the changelog");
  const releasedOn = dates.get(ctx.model.id) ?? fail("Changelog date heading of the release entry is unreadable");
  const status = stated.lifecycle === "ga" ? "active" : stated.lifecycle;
  // The page's own status statement is primary; the deprecations page and the changelog complete it.
  return { value: { status, releasedOn, retiresOn: stated.retiresOn }, sourceUrl: ctx.model.url, alsoFrom: [DEPRECATIONS, CHANGELOG] };
}

/** "chat" when the page states text output and text input; "other" when its stated output has no text. */
function statedClass(ctx: DetailContext): Confirmation["modelClass"] {
  const p = page(ctx), line = (label: string) => p.detailLines.filter((l) => l.startsWith(`- ${label} modalities: `));
  const [inputs, outputs] = [line("Input"), line("Output")];
  if (inputs.length !== 1 || outputs.length !== 1) return "unknown";
  const words = (l: string) => l.slice(l.indexOf(":") + 1).split(/,|\band\b/).map((w) => w.trim().toLowerCase()).filter(Boolean);
  const out = words(outputs[0]), input = words(inputs[0]);
  if (!out.includes("text")) return out.length && out.every((w) => w in MODALITY_WORDS) ? "other" : "unknown";
  return input.includes("text") ? "chat" : "unknown";
}

function confirm(ctx: DetailContext): Confirmation {
  openaiAdapter.identity(ctx);
  const status = pageStatus(ctx);
  // Anything the page leaves unsettled holds the model, with the page's own words as the reason.
  if (!status.certain) fail(status.reason);
  return { lifecycle: status.lifecycle, modelClass: statedClass(ctx) };
}

// ---- Adapter -----------------------------------------------------------------

export const openaiAdapter: ProviderAdapter = {
  provider: "openai",
  allowed(raw) {
    try {
      const url = new URL(raw);
      return url.protocol === "https:" && url.hostname === HOST && !url.port && !url.username && !url.password
        && !url.search && !url.hash && !/[?#@]/.test(raw) && ALLOWED_PATHS.test(url.pathname);
    } catch { return false; }
  },
  discoveryDocuments: [LINEUP, CATALOG],
  discover,
  confirmationDocuments: (model) => [model.url, DEPRECATIONS],
  confirm,
  detailDocuments: (model) => [model.url, FILE_INPUTS, DEPRECATIONS, CHANGELOG],
  identity(ctx) {
    const body = content(ctx.doc(ctx.model.url));
    const titles = [...body.matchAll(/^# (.+)$/gm)].map((m) => m[1].trim());
    if (titles.length !== 1 || titles[0] !== ctx.model.name) fail(`Model page title is not "${quote(ctx.model.name)}"`);
    const ids = [...body.matchAll(/^Model ID: `([^`]+)`\s*$/gm)].map((m) => m[1]);
    if (ids.length !== 1 || ids[0] !== ctx.model.id) fail(`Model page is not the page of ${quote(ctx.model.id)}`);
  },
  fields: {
    inputs(ctx) {
      const list = modalities(detail(page(ctx), /^- Input modalities: (.+)$/, "Input modalities"), "input");
      if (list.includes("image") && endpoints(page(ctx)).some((e) => PDF_ENDPOINTS.includes(e))) {
        // A changed guide holds the field rather than silently dropping PDF.
        if (!statesLine(content(ctx.doc(FILE_INPUTS)), PDF_SUPPORT)) fail("File-inputs guide no longer states which models receive PDF input as reviewed");
        list.push("pdf");
        return { value: list, sourceUrl: ctx.model.url, alsoFrom: [FILE_INPUTS] };
      }
      return { value: list, sourceUrl: ctx.model.url };
    },
    outputs: (ctx) => ({ value: modalities(detail(page(ctx), /^- Output modalities: (.+)$/, "Output modalities"), "output"), sourceUrl: ctx.model.url }),
    context(ctx) {
      const p = page(ctx);
      const tokens = count(detail(p, /^- (\S+) context window$/, "Context window"));
      const input = p.detailLines.some((l) => l.startsWith("- Maximum input tokens:")) ? count(detail(p, /^- Maximum input tokens: (.+)$/, "Maximum input tokens")) : undefined;
      return { value: { tokens, kind: "total", ...(input !== undefined ? { maxInput: input } : {}) }, sourceUrl: ctx.model.url };
    },
    output: (ctx) => ({ value: { tokens: count(detail(page(ctx), /^- (\S+) max output tokens$/, "Max output tokens")) }, sourceUrl: ctx.model.url }),
    reasoning(ctx) {
      const p = page(ctx);
      // Paragraph lines are joined so a sentence wrapped over two lines still matches.
      const intro = p.intro.replace(/([^\n])\n(?=[^\n])/g, "$1 ");
      const lists = [
        ...intro.matchAll(/`reasoning\.effort` supports ((?:`[a-z]+`(?: \(default\))?(?:, (?:and )?| and )?)+)\./g),
        ...intro.matchAll(/For a fixed \[reasoning effort\]\([^)\s]*\), choose ((?:`[a-z]+`(?:, (?:or )?| or )?)+)\./g),
      ].map((m) => [...m[1].matchAll(/`([a-z]+)`( \(default\))?/g)]);
      if (new Set(lists.map((l) => l.map((x) => x[0]).join())).size > 1) fail("Model page lists two different sets of reasoning levels");
      const items = lists[0] ?? null;
      const defaults = (items ?? []).filter((x) => x[2]).map((x) => x[1]);
      if (defaults.length > 1) fail("Model page names two default reasoning levels");
      const supported = p.detailLines.includes("- Reasoning token support");
      return { value: { levels: items ? items.map((x) => x[1]) : null, mode: supported ? "Reasoning supported" : null, default: defaults[0] ?? null }, sourceUrl: ctx.model.url };
    },
    pricing,
    access(ctx) {
      const p = page(ctx);
      const said = claims(p, ctx.model);
      if (said.held) fail(said.held);
      const supported = endpoints(p);
      if (!supported.length) fail("Model page lists no supported endpoint");
      return { value: `OpenAI API: ${supported.join(", ")}`, sourceUrl: ctx.model.url };
    },
    availability,
  },
};/** The reviewed verdict of a catalog heading; undefined for an unreviewed one (own keys only, so "constructor" is not a heading). */
const groupVerdict = (heading: string): Partial<Confirmation> | undefined => Object.prototype.hasOwnProperty.call(CATALOG_GROUPS, heading) ? CATALOG_GROUPS[heading] : undefined;

