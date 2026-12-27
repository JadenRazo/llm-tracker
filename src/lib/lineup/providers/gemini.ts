// Google (Gemini API) adapter. The docs are read as Markdoc: Markdown plus
// `{% tag attr="value" %}` blocks. Pages served in rendered form are rewritten
// to it first (see rendered-markdown.ts). Every identifier, name and label comes from
// the fetched documents; the constants below are structural anchors only.
// Documents are untrusted and up to 2 MiB: every scan here is linear (indexOf
// and line-by-line work, regular expressions only with bounded repetition).

import { cachedPrice, lifecycleWord, readable, statedOut } from "../rules";
import { anchored, cut, taggedForm } from "./rendered-markdown";
import type { AlsoListed, Confirmation, DetailContext, DiscoveredModel, DiscoveryResult, Evidence, FieldValues, Lifecycle, ModelClass, ProviderAdapter, WatchEntry } from "../types";

const ORIGIN = "https://aistudio.google.com";
const LINEUP = `${ORIGIN}/docs/models.md`;
const PRICING = `${ORIGIN}/docs/pricing.md`;
const DEPRECATIONS = `${ORIGIN}/docs/deprecations.md`;
const ALLOWED_PATH = /^\/docs\/(?:models(?:\/[a-z0-9][a-z0-9.-]{0,99})?|pricing|deprecations)\.md$/;
const MODEL_PATH = "/docs/models/";

// Structural anchors. If Google renames one, discovery or the named field fails
// loudly (and keeps its last verified value) instead of reading the wrong thing.
/** Heading of the table that annotates a family, e.g. "(Deprecated)". */
const allModelsHeading = (family: string) => `All ${family} models`;
/** Card spec labels: the model code, and the line that restricts a model to one API. */
const CARD_CODE = "Model code", CARD_API = "API";
/** Model page: the property table and its rows. */
const ROW_CODE = "Model code", ROW_TYPES = "Supported data types", ROW_LIMITS = "Token limits", ROW_CAPABILITIES = "Capabilities", ROW_VERSIONS = "Versions";
/** Model page and pricing page: the price section and its service tier. */
const PRICE_HEADING = "Pricing", STANDARD_TAB = "Standard";
const PAID_COLUMN = "Paid Tier, per 1M tokens in USD", FREE_COLUMN = "Free Tier";
/** Deprecations page column headers. */
const RELEASE_COLUMN = "Release date", SHUTDOWN_COLUMN = "Shutdown date";
const MAX_CELL = 100_000;

function need(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(message); }
const clean = (raw: string) => raw.replace(/[\u{E000}-\u{F8FF}]/gu, "").replace(/\s+/g, " ").trim();
const quote = (raw: string) => `"${clean(raw.slice(0, 400)).slice(0, 80)}"`;
const bounded = (raw: string) => { need(raw.length <= MAX_CELL, "Document part is implausibly long"); return raw; };
/** Readable text of a cell: links reduced to their text, footnote markers kept as "*". */
const plain = (raw: string) => clean(bounded(raw).replace(/\{% sup %\}[ \t\n]{0,20}\*[ \t\n]{0,20}\{% \/sup %\}/g, "*").replace(/\[([^\]\n]{0,300})\]\([^)\s]{0,300}\)/g, "$1"));
const untag = (raw: string) => clean(bounded(raw).replace(/\{% sup %\}[^{}]{0,300}\{% \/sup %\}/g, "").replace(/\{%[^%]{0,500}%\}/g, ""));
const lowerWord = (raw: string) => raw.trim().toLowerCase();

/** name="value" pairs of one Markdoc tag, read in one pass. */
function attributes(tag: string): Map<string, string> {
  const found = new Map<string, string>();
  let i = 0;
  while (i < tag.length) {
    const eq = tag.indexOf('="', i);
    if (eq < 0) break;
    let start = eq;
    while (start > i && /[a-z-]/.test(tag[start - 1])) start--;
    const end = tag.indexOf('"', eq + 2);
    if (end < 0) break;
    if (start < eq) found.set(tag.slice(start, eq), tag.slice(eq + 2, end));
    i = end + 1;
  }
  return found;
}


/**
 * Drops what a reader never sees as page content: HTML comments, scripts and
 * fenced code (prompts and samples). An ID found only there is never a model.
 */
const scrubbed = new Map<string, string>();
function scrub(body: string): string {
  // The same few documents are read by every field; keep the last results.
  const hit = scrubbed.get(body);
  if (hit !== undefined) return hit;
  const result = scrubOnce(body);
  if (scrubbed.size >= 6) scrubbed.delete(scrubbed.keys().next().value!);
  scrubbed.set(body, result);
  return result;
}
const scrubOnce = (body: string, cards = false) => taggedForm(cut(cut(cut(body, "<!--", "-->"), "<script", "</script>"), "<SCRIPT", "</SCRIPT>"), cards);

interface Section { title: string; id: string | null; body: string; before: string }
/** Level-2 sections; "## Title  {% id="x" %}". A quoted "> ##" line is not a heading; "# " ends a section. */
const sectioned = new Map<string, Section[]>();
function sections(body: string): Section[] {
  const hit = sectioned.get(body);
  if (hit) return hit;
  const result = sectionsOnce(body);
  if (sectioned.size >= 6) sectioned.delete(sectioned.keys().next().value!);
  sectioned.set(body, result);
  return result;
}
function sectionsOnce(body: string): Section[] {
  const found: Section[] = [];
  // Lines outside every section (before the first heading, or after a "# " heading) are kept
  // as the next section's "before", so that nothing in them can vanish unseen.
  let current: { title: string; id: string | null; lines: string[]; before: string } | null = null, outside: string[] = [];
  const close = () => { if (current) found.push({ title: current.title, id: current.id, body: current.lines.join("\n"), before: current.before }); current = null; };
  for (const line of body.split("\n")) {
    if (line.startsWith("## ")) {
      close();
      const text = line.slice(3).trimEnd(), tag = text.lastIndexOf("{%");
      const hasTag = tag >= 0 && text.endsWith("%}");
      // A rendered page that could not be translated still names its sections ("## Title {#id}"):
      // the section is found, and what it holds is then read or refused like any other.
      const anchor = hasTag ? null : anchored(text);
      current = { title: clean(hasTag ? text.slice(0, tag) : anchor ? anchor.title : text), id: hasTag ? attributes(text.slice(tag)).get("id") ?? null : anchor?.id ?? null, lines: [], before: outside.join("\n") };
      outside = [];
    } else if (line.startsWith("# ")) close();
    else if (current) current.lines.push(line);
    else outside.push(line);
  }
  close();
  // Text after the last section (under a final "# " heading) is kept as the "before" of an
  // empty, untitled last section: never a family, but scanned for links like any other text.
  if (outside.some((line) => line.trim())) found.push({ title: "", id: null, body: "", before: outside.join("\n") });
  return found;
}

/** Inner text of each "open-tag ... close" block; the open tag starts with "open" and ends at "%}". */
function blocks(body: string, open: string, close: string): { tag: string; inner: string }[] {
  const found: { tag: string; inner: string }[] = [];
  let at = 0;
  for (;;) {
    const start = body.indexOf(open, at);
    if (start < 0) return found;
    const tagEnd = body.indexOf("%}", start);
    if (tagEnd < 0) return found;
    const end = body.indexOf(close, tagEnd + 2);
    if (end < 0) return found;
    found.push({ tag: body.slice(start, tagEnd + 2), inner: body.slice(tagEnd + 2, end) });
    at = end + close.length;
  }
}
function onlyBlock(body: string, open: string, close: string, message: string): string {
  const found = blocks(body, open, close);
  need(found.length === 1, message);
  return found[0].inner;
}
/**
 * indexOf for a scan that only moves forward: a found position is reused until
 * the scan passes it, and "not found" is final, so many opening tags sharing
 * one distant (or missing) closer cost one search, not one each.
 */
function forward(body: string, needle: string): (from: number) => number {
  let last = -2;
  return (from) => (last === -1 || last >= from ? last : (last = body.indexOf(needle, from)));
}
/** Longest tag read; a longer one is broken markup. */
const MAX_TAG = 4000;
/** Each "open ... %}" tag. */
function tags(body: string, open: string): string[] {
  const found: string[] = [], tagEnd = forward(body, "%}");
  for (let at = body.indexOf(open); at >= 0; at = body.indexOf(open, at + 1)) {
    const end = tagEnd(at);
    if (end < 0) break;
    if (end - at <= MAX_TAG) found.push(body.slice(at, end + 2));
  }
  return found;
}
/** Removes whole blocks, open tag to close tag. */
const without = (body: string, open: string, close: string) => cut(body, open, close);

/** Rows of a Markdoc list-table; a cell starts at a two-space "* " bullet. */
function tableRows(table: string): string[][] {
  const rows: string[][] = [];
  let cells: string[] = [], cell: string[] | null = null;
  const endCell = () => { if (cell) cells.push(cell.join("\n").trim()); cell = null; };
  const endRow = () => { endCell(); if (cells.length) rows.push(cells); cells = []; };
  for (const line of table.split("\n")) {
    if (line.trim() === "---") endRow();
    else if (line.startsWith("  * ") || line === "  *") { endCell(); cell = [line.slice(4)]; }
    else cell?.push(line);
  }
  endRow();
  return rows;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
function isoDate(raw: string, what: string): string {
  const m = clean(raw).match(/^([A-Z][a-z]{2,8}) (\d{1,2}), (\d{4})$/);
  const month = m ? MONTHS.indexOf(m[1]) : -1;
  need(m && month >= 0, `Unrecognized ${what}: ${quote(raw)}`);
  const date = new Date(Date.UTC(Number(m[3]), month, Number(m[2])));
  need(date.getUTCDate() === Number(m[2]), `Invalid ${what}: ${quote(raw)}`);
  return date.toISOString().slice(0, 10);
}

// ---- Discovery ---------------------------------------------------------------

/** The model-page slug a link points at: relative or absolute, with or without ".md". */
function modelSlug(href: string): string | null {
  try {
    const url = new URL(href, ORIGIN);
    if (url.origin !== ORIGIN || !url.pathname.startsWith(MODEL_PATH)) return null;
    const slug = url.pathname.slice(MODEL_PATH.length).replace(/\.md$/, "");
    return /^[a-z0-9][a-z0-9._-]{0,99}$/.test(slug) ? slug : null;
  } catch { return null; }
}
const pageUrl = (slug: string) => `${ORIGIN}${MODEL_PATH}${slug}.md`;

interface Card { title: string; code: string | null; slug: string | null; badge: string | null; description: string; api: string | null; inner: string }
/** Every "{% card ... %}" of a section, block or self-closing, of any variant. */
function cards(body: string): Card[] {
  const found: Card[] = [], tagEnds = forward(body, "%}"), closes = forward(body, "{% /card %}");
  let at = 0, broken = false;
  for (;;) {
    const start = body.indexOf("{% card ", at);
    if (start < 0) return found;
    const tagEnd = tagEnds(start);
    if (tagEnd < 0) return found;
    if (tagEnd - start > MAX_TAG) {
      // Broken markup: recorded once as a card that cannot be read, never parsed per occurrence.
      if (!broken) found.push({ title: "", code: null, slug: null, badge: null, description: "", api: null, inner: "" });
      broken = true;
      at = start + 1;
      continue;
    }
    const tag = body.slice(start, tagEnd + 2), attrs = attributes(tag);
    let inner = "";
    at = tagEnd + 2;
    if (!tag.endsWith("/%}")) {
      const end = closes(at);
      if (end >= 0) { inner = body.slice(at, end); at = end; }
    }
    const specs = new Map<string, string>();
    for (const line of inner.split("\n")) {
      const s = line.length < 400 ? line.match(/^[ \t]*\*[ \t]+\*([^*\n]{1,80})\*[ \t]+\*\*([^*\n]{1,200})\*\*[ \t]*$/) : null;
      if (s) { const label = clean(s[1]); specs.set(label, specs.has(label) ? "" : clean(s[2])); }
    }
    const slugs = new Set<string>();
    for (const link of tags(inner, "{% button ").concat(attrs.has("href") ? [tag] : [])) {
      const slug = modelSlug(attributes(link).get("href") ?? "");
      if (slug) slugs.add(slug);
    }
    found.push({
      title: clean(attrs.get("title") ?? ""), code: specs.get(CARD_CODE) || null, slug: slugs.size === 1 ? [...slugs][0] : null,
      badge: attrs.get("badge") ?? null, description: clean(attrs.get("description") ?? ""), api: specs.get(CARD_API) ?? null, inner,
    });
  }
}

interface Annotation { name: string; slug: string; note: string | null }
/** A family's "All ... models" table: endpoint -> name, model page and parenthesised annotations. */
function annotations(table: string): Map<string, Annotation> {
  const found = new Map<string, Annotation>();
  for (const cells of tableRows(table)) {
    const id = cells.map((c) => c.length < 200 ? c.match(/^`([a-z0-9][a-z0-9._-]{0,99})`$/)?.[1] : undefined).find(Boolean);
    const named = cells.map((c) => c.length < 1000 ? clean(c.replaceAll("**", "")).match(/^\[([^\]]{1,200})\]\(([^)\s]{1,300})\)\s?(?:\(([^()]{0,300})\))?$/) : null).find(Boolean);
    const slug = named ? modelSlug(named[2]) : null;
    if (!id || !named || !slug) continue;
    found.set(id, found.has(id) ? { name: "", slug: "", note: "listed twice" } : { name: clean(named[1]), slug, note: named[3] === undefined ? null : clean(named[3]) });
  }
  return found;
}

/** Lifecycle labels of the model page's Versions lines ("Stable: `id`"), its own status field. */
function statedLifecycle(word: string): Lifecycle | null {
  const w = lowerWord(word);
  if (w === "stable") return "ga";
  if (w === "preview" || w === "experimental") return "preview";
  if (w === "deprecated" || w === "shut down") return "deprecated";
  return null;
}
/**
 * The reviewed exact values of the structured slots that belong to one entry.
 * A slot holding any other value makes the entry undecided (held), never excluded.
 */
/** Whether a card's badge is one of the reviewed values. */
export const reviewedBadge = (badge: string): boolean => BADGES.has(lowerWord(badge));
const BADGES = new Map<string, Lifecycle | null>([["stable", "ga"], ["new", null], ["preview", "preview"], ["experimental", "preview"], ["deprecated", "deprecated"]]);
const ANNOTATIONS = new Map<string, { lifecycle?: Lifecycle; other?: true }>([
  ["Deprecated", { lifecycle: "deprecated" }],
  ["Shut down", { lifecycle: "deprecated" }],
  ["Live API / WebSocket only", { other: true }],
  ["Live API / WebSocket only; audio input", { other: true }],
  ["Live Interactions API and `BidiGenerateContent`", { other: true }],
  ["Live Interactions API, `v1beta`", { other: true }],
]);
/** The reviewed card API lines: a model served only through the realtime interfaces. */
const SPECIAL_APIS = ["Live API (WebSocket) only", "Live Interactions (WebRTC/WS) & BidiGenerateContent", "Live Interactions (WebRTC & WebSocket) only"];

/**
 * A sentence that states a model's own status or access: a status after a
 * linking verb, "available in preview", or an access condition naming who may
 * use it. Vocabulary alone ("modernizing legacy code", "a mode in beta") is not
 * a statement, and neither is a limit on a quantity or feature ("limited to
 * certain regions", "limited to enterprise-grade image sizes"): access is
 * limited only to a named kind of organization, customer or user, or by
 * application or invitation. Availability or a limit qualified by a platform,
 * API or feature ("available in preview on the Live API", "limited to
 * enterprise customers for provisioned throughput") is about that feature.
 * Launch copy ("available to developers through the API") has no limiting word.
 */
const STATUS_STATEMENT = /\b(?:is|are|remains?|has been|have been|will be)\s(?:(?:currently|now|still|only)\s){0,2}(?:in\s(?:(?:a|an|public|private|limited|early)\s){0,2}(?:preview|beta|experimental)\b|(?:an?\s)?(?:experimental|preview|beta)\s(?:model|release|version)\b|available\sonly\b|only\savailable\b|(?:limited|restricted)\sto\s(?:(?:approved|select(?:ed)?|verified|allowlisted|trusted|certain|enterprise)\s){1,2}(?:organi[sz]ations?|customers|users|developers|projects|partners|accounts)\b(?!\s(?:on|in|through|via|for|with|when)\s)|deprecated\b|retired\b|shut\sdown\b|being\s(?:retired|deprecated|shut\sdown)\b)|\bavailable\sin\s(?:(?:a|an|public|private|limited|early)\s){0,2}(?:preview|beta)\b(?!\s(?:on|in|through|via|for|with|when)\s)|\b(?:only\s)?available\s(?:only\s)?to\s(?:(?:approved|select(?:ed)?|verified|allowlisted|trusted|certain|enterprise)\s){1,2}(?:organi[sz]ations?|customers|users|developers|projects|partners|accounts)\b(?!\s(?:on|in|through|via|for|with|when)\s)|\b(?:available\s)?(?:only\s)?by\s(?:application|invitation)\b|\brequires?\s(?:prior\s)?approval\b|\bfor\s(?:approved|verified|allowlisted)\s(?:organi[sz]ations?|customers|users|developers|projects|partners|accounts)\b|\b(?:research|limited|private)\spreview\b/i;
type Statement = { kind: "deprecated" | "preview" | "access"; sentence: string };
interface Found extends Statement { subject: string; ids: string[] }
/** Words between a subject and its status ("X is a research preview", "Access to X requires approval"). */
const LINKING = new Set(["is", "are", "was", "remain", "remains", "has", "have", "been", "will", "be", "a", "an", "now", "currently", "still", "only", "available"]);
const PRONOUNS = new Set(["it", "this model", "the model", "this version"]);
/** The subject in front of a status: linking words, a leading "Note:" and "Access to" removed. */
function subjectOf(prefix: string): string {
  const words = prefix.split(/\s+/).filter(Boolean);
  while (words.length && /^[,:;]*$/.test(words[words.length - 1])) words.pop();
  if (words.length) words[words.length - 1] = words[words.length - 1].replace(/[,:;]{1,10}$/, "");
  while (words.length && LINKING.has(words[words.length - 1].toLowerCase())) words.pop();
  return words.join(" ").replace(/^(?:note|important|caution|warning|info|tip):\s/i, "").replace(/^(?:access to|use of)\s/i, "");
}
/** Every status statement of a text, with its subject; one pass. */
function statusStatements(text: string): Found[] {
  if (text.length > MAX_CELL) return [{ kind: "access", sentence: "(a passage too long to read)", subject: "", ids: [] }];
  const found: Found[] = [];
  for (const sentence of plain(text).split(/(?<=[.!?])\s/)) {
    const m = sentence.length < 2000 ? STATUS_STATEMENT.exec(sentence) : null;
    if (!m) continue;
    const prefix = sentence.slice(0, m.index);
    found.push({ kind: /deprecat|retire|shut\sdown/i.test(m[0]) ? "deprecated" : /preview|beta|experimental/i.test(m[0]) ? "preview" : "access", sentence,
      subject: subjectOf(prefix), ids: [...prefix.matchAll(/`([a-z0-9][a-z0-9._-]{0,99})`/g)].map((x) => x[1]) });
  }
  return found;
}
/** The subjects that are exactly this model: its backticked ID, its name, or both. */
const ownSubjects = (id: string, name: string) => ["`" + id + "`", name, `${name} (\`${id}\`)`, `The ${name} model`, `${name} model`, `The \`${id}\` model`];
/** A subject that lists backticked IDs ("`a` and `b`"): a statement about each of them. */
const ID_LIST = /^`[a-z0-9][a-z0-9._-]{0,99}`(?:(?:,\s(?:and\s)?|\sand\s)`[a-z0-9][a-z0-9._-]{0,99}`){1,20}$/;
/**
 * Status statements in a text whose subject is this model; statements about
 * anything else (another model, a feature, a tier, an API) are not this
 * model's. "it" and "this model" count in text that belongs to this one model.
 * In "loose" mode (a card's own description, which can only hold) a statement
 * counts unless its subject names other model IDs.
 */
function statements(text: string, id: string, name: string, pronouns: boolean | "loose"): Statement[] {
  const own = ownSubjects(id, name);
  return statusStatements(text).filter((s) => s.sentence.startsWith("(a passage") || (pronouns === "loose" ? !s.ids.length || s.ids.includes(id) : own.includes(s.subject) || (s.ids.includes(id) && ID_LIST.test(s.subject)) || (pronouns && PRONOUNS.has(s.subject.toLowerCase()))));
}
/** Statements of shared text (a family's callouts) indexed by subject, so each entry is a lookup. */
function bySubject(texts: string[]): Map<string, Statement[]> {
  const index = new Map<string, Statement[]>();
  for (const text of texts) for (const s of statusStatements(text)) {
    const keys = s.sentence.startsWith("(a passage") ? [""] : ID_LIST.test(s.subject) ? s.ids.map((x) => "`" + x + "`") : [s.subject];
    for (const key of keys) index.set(key, [...(index.get(key) ?? []), s].slice(0, 5));
  }
  return index;
}
const callouts = (body: string) => blocks(body, "{% callout", "{% /callout %}").map((b) => b.inner);
/** Free-text words that may state a lifecycle when they appear in a model's own name or code. */
const NAME_WORDS = /\b(?:preview|experimental|exp|beta|deprecated|legacy|retired)\b/i;

interface Listed { lifecycle: Lifecycle; modelClass: ModelClass; undecided: string[] }
/**
 * What the lineup document itself says about one entry. Only the entry's own
 * structured slots state anything, and only with a reviewed exact value: its
 * card badge, its table row's annotation, its card's API line. Any other value
 * there, a status statement in a callout or description whose subject is this
 * model, or a lifecycle word in its name or code makes the entry undecided: it
 * is held, never excluded quietly and never published. Silence is unknown.
 */
function listed(card: Card | null, id: string, name: string, row: Annotation | undefined, familyStatements: Map<string, Statement[]>): Listed {
  const lifecycles: Lifecycle[] = [], undecided: string[] = [];
  let other = false;
  const badge = card?.badge;
  if (badge != null) {
    const key = lowerWord(badge);
    const stated = BADGES.get(key);
    if (stated === undefined) undecided.push(badge ? `unreviewed badge "${badge.slice(0, 40)}"` : "a linked entry without a badge");
    else if (stated) lifecycles.push(stated);
  }
  if (row?.note != null) {
    const known = ANNOTATIONS.get(row.note);
    if (!known) undecided.push(`unreviewed annotation "${row.note.slice(0, 40)}"`);
    else { if (known.lifecycle) lifecycles.push(known.lifecycle); if (known.other) other = true; }
  }
  if (card?.api != null) {
    if (SPECIAL_APIS.includes(card.api)) other = true;
    else undecided.push(`unreviewed API line "${card.api.slice(0, 40)}"`);
  }
  // Callouts never state: a statement about this model holds it, one about anything else is nothing.
  for (const key of ["", ...ownSubjects(id, name)]) for (const s of familyStatements.get(key) ?? []) undecided.push(`callout: ${quote(s.sentence)}`);
  for (const text of callouts(card?.inner ?? "")) for (const s of statements(text, id, name, true)) undecided.push(`callout: ${quote(s.sentence)}`);
  for (const text of [name, row?.name ?? "", id.replace(/[-._]/g, " ")]) {
    const word = text.slice(0, 300).match(NAME_WORDS)?.[0];
    if (word) undecided.push(`"${word}" in the name or code`);
  }
  for (const s of statements(card?.description ?? "", id, name, "loose")) undecided.push(`description: ${quote(s.sentence)}`);
  const lifecycle: Lifecycle = lifecycles.includes("deprecated") ? "deprecated" : lifecycles.includes("preview") ? "preview" : lifecycles.includes("ga") ? "ga" : "unknown";
  return { lifecycle, modelClass: other ? "other" : "unknown", undecided };
}

type Item = { model: Omit<DiscoveredModel, "position"> } | { watch: Omit<WatchEntry, "position"> };
interface Family { items: Item[]; current: boolean; complete: boolean }
/** One family section: its cards, in order, and the rows of its "All ... models" table without a card. */
function family(section: Section, annotated: Section | undefined, seenAt: string, filed: Set<string>): Family {
  const where = `"${section.title.slice(0, 80)}"`;
  const evidence = (note: string): Evidence[] => [{ kind: "docs-lineup", url: LINEUP, seenAt, note }];
  if (section.body.length > MAX_CELL) return { items: [{ watch: { id: "", name: section.title.slice(0, 120), evidence: evidence("section"), reason: `Section ${where} is too long to read` } }], current: false, complete: false };
  const rows = new Map<string, Annotation>();
  for (const t of annotated ? blocks(annotated.body, "{% table", "{% /table %}") : []) for (const [id, row] of annotations(t.inner)) rows.set(id, row);
  const bySlug = new Map([...rows].map(([id, row]) => [row.slug, id]));
  const familyStatements = bySubject([...callouts(section.body), ...callouts(annotated?.body ?? "")]);
  const items: Item[] = [], ids = new Set<string>();
  const add = (id: string, name: string, slug: string, tagline: string | null, card: Card | null, note: string) => {
    if (ids.has(id)) return;
    ids.add(id);
    const read = listed(card, id, name, rows.get(id), familyStatements);
    items.push({ model: { id, name, tagline, url: pageUrl(slug), releasedOn: null, lifecycle: read.lifecycle, modelClass: read.modelClass, evidence: evidence(note),
      ...(read.undecided.length ? { undecided: read.undecided.join("; ").slice(0, 280) } : {}) } });
  };
  const used = new Set([...rows.values()].map((row) => row.slug));
  for (const card of cards(section.body)) {
    for (const slug of linkedSlugs(card.inner)) used.add(slug);
    if (card.slug) used.add(card.slug);
    // The ID is the card's model code; a card without one is identified only
    // through the family table's row for the same model page. The page URL is
    // the card's own link; confirmation checks that page's model code.
    const id = card.code ?? (card.slug ? bySlug.get(card.slug) ?? null : null);
    if (!id || !card.title || !card.slug) {
      items.push({ watch: { id: (id ?? card.slug ?? "").slice(0, 100), name: card.title.slice(0, 120) || null, evidence: evidence(`card in ${where}`), ...(card.slug ? { url: pageUrl(card.slug) } : {}),
        reason: !id ? `Card in ${where} without a readable model ID` : !card.title ? `Card in ${where} without a title` : `Card in ${where} without a single model page link` } });
      continue;
    }
    add(id, card.title, card.slug, card.description || null, card, `card in ${where}`);
  }
  // Rows of the family table without a card: listed by the provider, never a current card.
  for (const [id, row] of rows) if (row.name) add(id, row.name, row.slug, null, null, `row of "${allModelsHeading(section.title).slice(0, 80)}"`);
  // A model page linked anywhere else in the family (a line that is neither a card nor a table
  // row the code can read) is recorded ahead of the family's entries: it may be a new model.
  // Not a link in a callout (a pointer to a replacement or a migration note), and not a model
  // that the page files as a card or table row in any section (an older model mentioned in passing).
  const strays = unfiledLinks([section.body, annotated?.body ?? ""], new Set([...used, ...filed]));
  items.unshift(...strays.map((slug) => ({ watch: { id: slug, name: null, url: pageUrl(slug), evidence: evidence(`link in ${where}`), reason: `Model page "${slug}" is linked in ${where} but is not a card or a readable table row` } })));
  const models = items.flatMap((i) => ("model" in i ? [i.model] : []));
  return {
    items,
    // Current: an entry the lineup document does not rule out. An undecided entry counts,
    // so that a family the code cannot settle stops discovery rather than letting an
    // older family through on a first run.
    current: models.some((m) => !statedOut(m) && !lifecycleWord(m)),
    complete: models.length > 0 && items.every((i) => "model" in i),
  };
}

/** Links to model pages, outside callouts, that are not in `known`; at most MAX_STRAYS. */
function unfiledLinks(texts: string[], known: Set<string>): string[] {
  const found = new Set<string>();
  for (const text of texts) for (const slug of linkedSlugs(without(text, "{% callout", "{% /callout %}"))) if (!known.has(slug) && found.size < MAX_STRAYS) found.add(slug);
  return [...found];
}
/** Every model page the lineup document files as a card or a table row, in any section. */
function filedSlugs(all: Section[]): Set<string> {
  const filed = new Set<string>();
  for (const section of all) {
    for (const card of cards(section.body)) {
      if (card.badge === "") continue; // may be a sentence (see rendered-markdown.ts): it files nothing
      if (card.slug) filed.add(card.slug);
      for (const slug of linkedSlugs(card.inner)) filed.add(slug);
    }
    for (const t of blocks(section.body, "{% table", "{% /table %}")) for (const row of annotations(t.inner).values()) if (row.slug) filed.add(row.slug);
  }
  return filed;
}
/** Model page slugs linked from a text (Markdown links and href attributes), each once. */
const MAX_STRAYS = 20;
function linkedSlugs(text: string): string[] {
  const found = new Set<string>();
  for (let at = text.indexOf(MODEL_PATH); at >= 0; at = text.indexOf(MODEL_PATH, at + 1)) {
    const m = text.slice(at + MODEL_PATH.length, at + MODEL_PATH.length + 110).match(/^[a-z0-9][a-z0-9._-]{0,99}/);
    if (m) found.add(m[0].replace(/\.md$/, "").replace(/\.+$/, ""));
  }
  return [...found];
}

const looksLikeFamily = (s: Section) => s.body.includes("{% card ") || s.body.includes('{% table variant="model" %}') || s.body.includes(MODEL_PATH);
/**
 * The family sections run from the first section that looks like a model
 * family (cards, a model table or links to model pages) to the first section that does not; a
 * family's own "All ... models" section belongs to it. The current family is
 * the first of them with at least one entry the lineup document does not
 * itself rule out. Earlier families are returned so each entry is recorded,
 * and an earlier family that cannot be read in full also yields a lineup watch
 * entry naming it, listed before everything after it: that entry is held, so
 * the flagship cannot move to an older generation behind an unread section.
 * Later families are older generations and are not returned.
 */
function discover(doc: (url: string) => string | null, seenAt: string): DiscoveryResult {
  const raw = doc(LINEUP);
  need(raw !== null, "Lineup document was not fetched");
  const all = sections(scrubOnce(raw, true));
  const start = all.findIndex(looksLikeFamily);
  need(start >= 0, "Lineup document has no section of cards or models");
  const models: DiscoveredModel[] = [], watch: WatchEntry[] = [];
  let position = 0;
  const taken = new Set<string>(), filed = filedSlugs(all);
  const take = (items: Item[]) => {
    for (const item of items) {
      if ("watch" in item) watch.push({ ...item.watch, position: position++ });
      else if (!taken.has(item.model.id)) { taken.add(item.model.id); models.push({ ...item.model, position: position++ }); }
    }
  };
  // Text outside every section, up to and inside the family run (the page's introduction
  // above the first heading included). A card there is a structural entry that could not be
  // read: recorded first and held. A link in prose there is not a lineup entry.
  const outside = (s: Section | undefined) => {
    if (!(s?.before ?? "").includes("{% card ")) return;
    watch.push({ id: "", name: null, evidence: [{ kind: "docs-lineup", url: LINEUP, seenAt, note: "outside sections" }], position: position++, reason: "A card sits outside any model family section" });
  };
  for (let i = 0; i <= start; i++) outside(all[i]);
  let i = start;
  for (; i < all.length && looksLikeFamily(all[i]); i++) {
    const section = all[i], next = all[i + 1];
    const annotated = next?.title === allModelsHeading(section.title) ? next : undefined;
    if (i > start) outside(section);
    if (annotated) { outside(annotated); i++; }
    const read = family(section, annotated, seenAt, filed);
    if (!read.current && !read.complete) {
      watch.push({ id: "", name: section.title.slice(0, 120), evidence: [{ kind: "docs-lineup", url: LINEUP, seenAt, note: "section" }], position: position++,
        reason: `Section "${section.title.slice(0, 80)}" above the current family could not be read as a model family` });
    }
    take(read.items);
    if (read.current) { i++; break; }
  }
  need(models.length || watch.length, "Lineup document lists no model");
  // Everything after the last section read (the current family, or where the run of families ended).
  return { models, watch, alsoListed: alsoListed(all.slice(i)) };
}

const MAX_ALSO_LISTED = 500;
/**
 * Every model page linked anywhere below the current section (Markdown links,
 * card and component hrefs, table rows, text under a final "# " heading), as
 * the page URL a model would have, with the page slug as its ID. They are not
 * lineup entries (a highlight section above the family, one section per model,
 * a new generation on top all leave published models further down). Nothing about
 * these models is read here: the rule only learns that a published model which
 * left the current section is still on the page, and then holds it or lets its
 * own page remove it. Models of the current section are left to the rule,
 * which ignores them by ID. Never publishes anything.
 */
function alsoListed(later: Section[]): AlsoListed[] {
  const found = new Map<string, AlsoListed>();
  for (const section of later) for (const text of [section.before, section.body]) for (const slug of linkedSlugs(text)) {
    const url = pageUrl(slug);
    if (found.size >= MAX_ALSO_LISTED) return [...found.values()];
    if (!found.has(url)) found.set(url, { id: slug, url });
  }
  return [...found.values()];
}

// ---- Model page --------------------------------------------------------------

interface ModelPage { url: string; body: string; rows: Map<string, string> }
const pages = new Map<string, { url: string; page: ModelPage | Error }>();
/** The model page's property table, parsed once per document body (a failure too). */
function modelPage(ctx: DetailContext): ModelPage {
  const url = ctx.model.url, raw = ctx.doc(url);
  let hit = pages.get(raw);
  if (hit?.url !== url) {
    let page: ModelPage | Error;
    try { page = parsePage(url, scrub(raw)); } catch (error) { page = error instanceof Error ? error : new Error(String(error)); }
    hit = { url, page };
    if (pages.size >= 6) pages.delete(pages.keys().next().value!);
    pages.set(raw, hit);
  }
  if (hit.page instanceof Error) throw hit.page;
  return hit.page;
}
function parsePage(url: string, body: string): ModelPage {
  const rows = new Map<string, string>();
  for (const cells of tableRows(bounded(onlyBlock(body, '{% table variant="model" %}', "{% /table %}", "Model page specification table missing or ambiguous")))) {
    if (cells.length !== 2) continue;
    const label = untag(cells[0]);
    need(!rows.has(label), `Model page specification repeated: ${quote(label)}`);
    rows.set(label, cells[1]);
  }
  return { url, body, rows };
}
function row(page: ModelPage, label: string): string {
  const value = page.rows.get(label);
  need(value !== undefined, `Model page has no "${label}" row`);
  return value;
}
/** "**Label** value" lines of one cell. */
const labelledCells = new Map<string, Map<string, string>>();
function labelled(cell: string): Map<string, string> {
  const hit = labelledCells.get(cell);
  if (hit) return hit;
  const found = new Map<string, string>();
  if (labelledCells.size >= 16) labelledCells.delete(labelledCells.keys().next().value!);
  labelledCells.set(cell, found);
  for (const line of cell.split("\n")) {
    const m = line.length < 2000 && line.includes("**") ? line.match(/^[ \t]*\*\*([^*\n]{1,120})\*\*[ \t]+(\S.*)$/) : null;
    if (m) found.set(clean(m[1]), plain(m[2]));
  }
  return found;
}
/** The page title and model code must be this model's. */
function checkIdentity(page: ModelPage, model: DiscoveredModel) {
  const title = page.body.split("\n").find((line) => line.startsWith("# "))?.slice(2);
  need(title !== undefined && clean(title) === model.name, `Model page is titled ${quote(title ?? "(none)")}`);
  const code = plain(row(page, ROW_CODE));
  need(code === "`" + model.id + "`", `Model page is for ${quote(code)}`);
}
/** The Versions property's line naming exactly this model ID: "Stable: `id`", "Preview: `id`". */
function versionStatus(page: ModelPage, id: string): { lifecycle: Lifecycle; label: string | null } {
  const labels: string[] = [];
  for (const line of row(page, ROW_VERSIONS).split("\n")) {
    const m = line.length < 400 ? line.match(/^[ \t]*\*[ \t]+([A-Za-z][A-Za-z ]{0,30}):[ \t]*`([^`\n]{1,100})`[ \t]*$/) : null;
    if (m && m[2] === id) labels.push(m[1]);
  }
  if (labels.length !== 1) return { lifecycle: "unknown", label: null };
  return { lifecycle: statedLifecycle(labels[0]) ?? "unknown", label: labels[0] };
}

/**
 * The model page states its own status only in its Versions line. Anything
 * else on the page (a callout, note, sentence or list item, anywhere) whose
 * subject is this model's status or access is not read but held: this throws,
 * quoting it. Statements about a feature, a tier or another model are nothing.
 */
function rejectPageStatements(page: ModelPage, model: DiscoveredModel): void {
  for (const box of callouts(page.body)) {
    const s = statements(box, model.id, model.name, true)[0];
    need(!s, `Model page states its status in a callout: ${quote(s?.sentence ?? "")}`);
  }
  for (const paragraph of without(page.body, "{% callout", "{% /callout %}").split(/\n[ \t]*\n/)) {
    const s = statements(paragraph.replace(/\{%[^%]{0,500}%\}/g, " "), model.id, model.name, true)[0];
    need(!s, `Model page states its status in prose: ${quote(s?.sentence ?? "")}`);
  }
}

const MODALITY: Record<string, FieldValues["inputs"][number]> = { text: "text", image: "image", images: "image", video: "video", videos: "video", audio: "audio", pdf: "pdf", pdfs: "pdf" };
/** Kinds Google names inside "Documents (...)": PDF is recorded as such, the others as documents. */
const DOCUMENT_KIND: Record<string, FieldValues["inputs"][number]> = { pdf: "pdf", office: "document", opendocument: "document" };
function topLevelItems(text: string): string[] {
  const items: string[] = [];
  let depth = 0, item = "";
  const push = () => { const text = item.trim().replace(/^and\s/i, ""); for (const part of text.includes("(") ? [text] : text.split(" and ")) if (part.trim()) items.push(part.trim()); item = ""; };
  for (const ch of text) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) push(); else item += ch;
  }
  push();
  return items;
}
function modalities(page: ModelPage, label: string): FieldValues["inputs"] {
  const text = labelled(row(page, ROW_TYPES)).get(label);
  need(text, `Model page states no ${label.toLowerCase()} modalities`);
  const found: FieldValues["inputs"] = [];
  for (const item of topLevelItems(text)) {
    const documents = item.length < 300 ? item.match(/^documents? ?\(([^()]{1,200})\)$/i) : null;
    const kinds = documents ? documents[1].split(",").map((k) => DOCUMENT_KIND[lowerWord(k)]) : [MODALITY[lowerWord(item)]];
    need(kinds.length && kinds.every(Boolean), `Unrecognized ${label.toLowerCase()} modality ${quote(item)} in ${quote(text)}`);
    for (const kind of kinds) if (!found.includes(kind)) found.push(kind);
  }
  return found;
}

const LIMIT_LABELS = { shared: "Context window (unified input and output token limit)", input: "Input token limit", max: "Max output", output: "Output token limit" };
/**
 * The two reviewed ways a page states a default limit and the long-decode limit. The second
 * does not name long decode; the provider's long-decode guide lists the model that uses it.
 */
const LONG_OUTPUT = [
  /^([\d,]{1,20}) \(default synchronous\) \/ up to ([\d,]{1,20}) \(with long decode\)$/,
  /^([\d,]{1,20}) \(default per request\) \/ up to ([\d,]{1,20}) \(shared across the unified \d{1,3}[KM]-token context window\)$/,
];
function limits(page: ModelPage): Map<string, string> {
  const found = labelled(row(page, ROW_LIMITS));
  for (const label of found.keys()) need(Object.values(LIMIT_LABELS).includes(label), `Unrecognized token limit ${quote(label)}`);
  return found;
}
function tokens(raw: string, what: string): number {
  need(raw.length < 20 && /^\d{1,3}(?:,\d{3}){0,4}$/.test(raw), `Unrecognized ${what}: ${quote(raw)}`);
  return Number(raw.replaceAll(",", ""));
}

// ---- Prices ------------------------------------------------------------------

function rejectUnknownPriceConditions(text: string) {
  const money = /\$|\b(?:prices?|pricing|rates?|costs?|surcharge|billed|charges?)\b/i;
  const conditional = /\b(?:above|over|exceed\w{0,10}|more than|long.context|introductory|until|through|starting|effective|double\w{0,10}|triple\w{0,10}|surcharge|additional|extra)\b|\d{1,12}(?:\.\d{1,12})?\s{0,3}[\u{D7}x]/iu;
  for (const sentence of bounded(text).split(/(?<=[.!?])\s/)) need(!(money.test(sentence) && conditional.test(sentence)), `Unrecognized pricing condition: ${quote(sentence)}`);
}
function exactRate(raw: string): number {
  const m = clean(raw).match(/^\$(\d{1,6}(?:\.\d{1,6})?)$/);
  need(m, `Unrecognized token rate: ${quote(raw)}`);
  return Number(m[1]);
}
interface Scheduled { initial: number; change?: { date: string; value: number } }
/** "$4.00", or "$2.00 through November 30, 2026. $4.00 starting December 1, 2026." */
function scheduledRate(raw: string): Scheduled {
  const text = clean(raw);
  if (/^\$[\d.]{1,14}$/.test(text)) return { initial: exactRate(text) };
  const m = text.length < 200 ? text.match(/^\$(\d{1,6}(?:\.\d{1,6})?) through ([A-Za-z]{3,9} \d{1,2}, \d{4})\. ?\$(\d{1,6}(?:\.\d{1,6})?) starting ([A-Za-z]{3,9} \d{1,2}, \d{4})\.$/) : null;
  need(m, `Unrecognized price conditions: ${quote(text)}`);
  const end = isoDate(m[2], "price date"), start = isoDate(m[4], "price date");
  need(Date.parse(start) - Date.parse(end) === 86_400_000, "Price schedule contains a gap or overlap");
  return { initial: Number(m[1]), change: { date: start, value: Number(m[3]) } };
}

const CACHING_ROW = "Context caching price";
/** What the caching row says beside the price of reading: the price of storing, and who controls the cache. Reviewed, and taken off before the price is read. */
const STORAGE_PRICE = / \$\d{1,6}(?:\.\d{1,6})? \/ 1,000,000 tokens per hour \(storage price\)(?: (?:through|starting) [A-Za-z]{3,9} \d{1,2}, \d{4}\.)?/g;
const IMPLICIT_ONLY = / Implicit caching only \((?:(\d{1,2}(?:\.\d{1,2})?)% discount; )?explicit caching is not supported\)\.$/;
/**
 * The price of text read again, or nothing: a cell in any other form (a price per kind of input or
 * per prompt length, storage alone) is not read. Its changes must be those of the input price, and
 * a discount named beside it must give the stated amounts.
 */
function cachedRate(cells: string[], input: Scheduled): Scheduled | undefined {
  if (cells.length !== 1) return undefined;
  const remark = cells[0].match(IMPLICIT_ONLY);
  const cached = readable(() => scheduledRate((remark ? cells[0].slice(0, remark.index) : cells[0]).replace(STORAGE_PRICE, "")));
  if (!cached || (cached.change && cached.change.date !== input.change?.date)) return undefined;
  const share = remark?.[1] === undefined ? null : 1 - Number(remark[1]) / 100;
  const agrees = (price: number, full: number) => share === null || Math.abs(price - full * share) < 1e-9;
  return agrees(cached.initial, input.initial) && (!cached.change || agrees(cached.change.value, input.change!.value)) ? cached : undefined;
}

const SEARCH_BILLING = "* A customer-submitted request to Gemini may result in one or more queries to Google Search. You will be charged for each individual search query performed.";
/** Footnotes of the tiers this code does not read. Neither qualifies a Standard rate. */
const TIER_FOOTNOTES = [SEARCH_BILLING, "* Discounts and model availability are subject to change."];
const BILLS_ALL_TOKENS = "Every token the model processes is counted and billed, including thinking tokens and internal tool system instructions and function declarations when using grounding.";
const PRICE_ROWS = ["Input price", "Output price", "Output price (including thinking tokens)", CACHING_ROW, "Grounding with Google Search", "Grounding with Google Search*", "Grounding with Google Maps", "Used to improve our products"];

interface PriceNotes { noFreeTier: boolean; noProPlan: boolean; billsAllTokens: boolean }
/** Each sentence of the section's notes must be one of the reviewed statements. */
function priceNotes(scope: string, name: string): PriceNotes {
  const notes: PriceNotes = { noFreeTier: false, noProPlan: false, billsAllTokens: false };
  for (const callout of blocks(without(scope, "{% tabs %}", "{% /tabs %}"), '{% callout type="note" %}', "{% /callout %}")) {
    for (const sentence of plain(callout.inner).replace(/^Note: /, "").split(/(?<=\.) /).filter(Boolean)) {
      if (sentence === `${name} is not available on the Free tier.`) notes.noFreeTier = true;
      else if (sentence === `${name} is not available on the Free tier or on the Google AI Pro plan.`) notes.noFreeTier = notes.noProPlan = true;
      else if (sentence === BILLS_ALL_TOKENS) notes.billsAllTokens = true;
      else throw new Error(`Unrecognized pricing note: ${quote(sentence)}`);
    }
  }
  return notes;
}
/** The Standard tier's table: header and rows, cells as plain text. */
function standardTable(scope: string): { header: string[]; body: string[][]; footnote: string; others: { title: string; text: string }[] } {
  const tabs = onlyBlock(scope, "{% tabs %}", "{% /tabs %}", "Pricing tiers missing or ambiguous");
  const tiers = blocks(tabs, "{% tab ", "{% /tab %}");
  const stray = clean(without(tabs, "{% tab ", "{% /tab %}"));
  need(!stray, `Unrecognized content between pricing tiers: ${quote(stray)}`);
  const standard = tiers.filter((t) => attributes(t.tag).get("title") === STANDARD_TAB);
  need(standard.length === 1, "Standard pricing tier missing or ambiguous");
  const [header, ...body] = tableRows(onlyBlock(standard[0].inner, "{% table %}", "{% /table %}", "Standard pricing table missing or ambiguous")).map((cells) => cells.map(plain));
  need(header?.length === 3 && body.length && body.every((cells) => cells.length === 3), "Unrecognized standard pricing table layout");
  return { header, body, footnote: plain(without(standard[0].inner, "{% table %}", "{% /table %}")), others: tiers.filter((t) => t !== standard[0]).map((t) => ({ title: attributes(t.tag).get("title") ?? "", text: without(t.inner, "{% table %}", "{% /table %}") })) };
}

const DATE = /\b(?:January|February|March|April|May|June|July|August|September|October|November|December)\s(?:\d{1,2},?\s)?\d{4}\b|\b\d{4}-\d{2}-\d{2}\b/;
const MONEY = /\$\s?\d|\bUSD\b|\d\s?(?:dollars|cents)\b/i;
/** A sentence outside the reviewed price tables that ties an amount to a date is an announced change this code does not read. */
function rejectDatedPrices(body: string) {
  for (const paragraph of without(body, "{% tabs %}", "{% /tabs %}").split(/\n[ \t]*\n/)) rejectDatedPrice(paragraph);
}
function rejectDatedPrice(paragraph: string) {
  if (!MONEY.test(paragraph)) return;
  for (const sentence of plain(paragraph.replace(/\{%[^%]{0,500}%\}/g, " ")).split(/(?<=[.!?])\s/)) need(!(MONEY.test(sentence) && DATE.test(sentence)), `Unrecognized dated price statement: ${quote(sentence)}`);
}

/** Standard paid rates of one price section (model page or pricing page), with every reviewed check. */
function readPrices(scope: string, name: string): FieldValues["pricing"] {
  // Outside the tiers: a header around the model code, a description, notes.
  for (const layout of blocks(scope, "{% two-column-layout %}", "{% /two-column-layout %}")) rejectUnknownPriceConditions(plain(layout.inner.replace(/\{%[^%]{0,500}%\}/g, " ")));
  const rest = without(without(without(scope, "{% tabs %}", "{% /tabs %}"), "{% two-column-layout %}", "{% /two-column-layout %}"), '{% callout type="note" %}', "{% /callout %}").replaceAll("{% hr /%}", "");
  const stray = rest.split("\n").find((line) => line.includes("{%") || /^\s*[|<>]/.test(line));
  need(stray === undefined, `Unrecognized pricing section content: ${quote(stray ?? "")}`);
  for (const paragraph of rest.split(/\n[ \t]*\n/)) rejectUnknownPriceConditions(plain(paragraph));
  const notes = priceNotes(scope, name);
  const { header, body, footnote, others } = standardTable(scope);
  // Nothing follows the tiers. The rendered docs do not mark where the last tier ends, so what stands
  // after its table may speak for every tier, in any spelling: none of it is read, so none is accepted.
  const tail = scope.slice(scope.lastIndexOf("{% /tabs %}") + "{% /tabs %}".length).replaceAll("{% hr /%}", "");
  need(!clean(bounded(tail)), `Unrecognized text after the pricing tiers: ${quote(tail)}`);
  // A "*" in the Standard table is explained under it, in the tier, by the one reviewed footnote. A mark
  // explained only after the last tier, or nowhere, or any other mark, is a qualifier this code has not read.
  for (const cell of [header, ...body].flat()) need(!cell.endsWith("**") && (!cell.endsWith("*") || !!footnote), `Standard pricing table marks a footnote that is not under it: ${quote(cell)}`);
  // Only the Standard tier is read. The rendered docs do not say where the last tier ends, so a sentence
  // in another tier may speak for all of them: its notes may state no price condition or dated price,
  // and under its table only the reviewed footnotes are accepted.
  for (const tier of others) {
    for (const note of blocks(tier.text, "{% callout", "{% /callout %}")) for (const paragraph of note.inner.split(/\n[ \t]*\n/)) { rejectUnknownPriceConditions(plain(paragraph)); rejectDatedPrice(paragraph); }
    let unknown = plain(without(tier.text, "{% callout", "{% /callout %}"));
    for (const known of TIER_FOOTNOTES) unknown = unknown.replace(known, "");
    need(!clean(unknown), `Unrecognized footnote in the ${tier.title.slice(0, 40)} pricing tier: ${quote(unknown)}`);
  }
  const unknownFootnote = clean(footnote.replace(SEARCH_BILLING, ""));
  need(!unknownFootnote, `Unrecognized standard pricing qualifier: ${quote(unknownFootnote)}`);
  for (const cells of body) need(PRICE_ROWS.includes(cells[0]), `Unrecognized standard pricing row: ${quote(cells[0])}`);
  const paid = header.indexOf(PAID_COLUMN);
  need(paid > 0, `Unrecognized pricing unit or currency: ${quote(header.join(" | "))}`);
  const rate = (labels: string[], what: string) => {
    const matching = body.filter((cells) => labels.includes(cells[0]));
    need(matching.length === 1, `${what} price row missing or ambiguous`);
    return { ...scheduledRate(matching[0][paid]), label: matching[0][0] };
  };
  const input = rate(["Input price"], "Input"), output = rate(["Output price", "Output price (including thinking tokens)"], "Output");
  need(input.change?.date === output.change?.date, "Input and output price schedules differ");
  const cached = cachedRate(body.filter((cells) => cells[0] === CACHING_ROW).map((cells) => cells[paid]), input);
  const note = [
    `Standard paid API rates${output.label.includes("thinking") ? "; output includes thinking tokens" : ""}. Caching, batch, service tiers and grounding have separate rates.`,
    notes.billsAllTokens ? "Every processed token is billed, including internal tool system instructions and function declarations when grounding." : "",
    footnote.includes(SEARCH_BILLING) ? "Google Search grounding is billed per individual search query." : "",
  ].filter(Boolean).join(" ");
  // A change without a cached price of its own carries none: today's is never kept for a later input price.
  const changes = input.change && output.change ? [{ effectiveAt: input.change.date, input: input.change.value, output: output.change.value, ...cachedPrice(cached?.change?.value, input.change.value) }] : [];
  return { input: input.initial, output: output.initial, ...cachedPrice(cached?.initial, input.initial), changes, note };
}
/** The same price without its cached prices: what two pages must agree on for the price to stand. */
const uncached = (p: FieldValues["pricing"]): FieldValues["pricing"] => ({ input: p.input, output: p.output, changes: p.changes.map((c) => ({ effectiveAt: c.effectiveAt, input: c.input, output: c.output })), note: p.note });
const cachedPrices = (p: FieldValues["pricing"]) => JSON.stringify([p, ...p.changes].map((v) => v.cachedInput ?? null));

/** Free-tier availability as the section states it, in its notes and its Free Tier column. */
function readAccess(scope: string, name: string): string {
  const notes = priceNotes(scope, name);
  const { header, body } = standardTable(scope);
  const free = header.indexOf(FREE_COLUMN);
  need(free > 0, `Unrecognized pricing columns: ${quote(header.join(" | "))}`);
  const cells = body.filter((c) => c[0] === "Input price" || c[0].startsWith("Output price")).map((c) => c[free]);
  need(cells.length === 2, "Input and output price rows missing");
  for (const cell of cells) need(cell === "Not available" || cell === "Free of charge", `Unrecognized free-tier entry: ${quote(cell)}`);
  const freeTier = cells.every((c) => c === "Free of charge");
  need(freeTier || cells.every((c) => c === "Not available"), "Free-tier input and output entries disagree");
  need(!(freeTier && notes.noFreeTier), "Free-tier note contradicts the free-tier column");
  return freeTier ? "Free and paid API tiers" : notes.noProPlan ? "Paid API tier only; not on the free tier or the Google AI Pro plan" : "Paid API tier only; not on the free tier";
}

/** The model page's own "Pricing" section, or null when the page has none. */
function pagePrices(page: ModelPage): string | null {
  const found = sections(page.body).filter((s) => s.title === PRICE_HEADING);
  need(found.length <= 1, "Model page has more than one pricing section");
  return found[0] ? bounded(found[0].body) : null;
}
/** This model's section of the shared pricing page, keyed by model ID, or null when it has none. */
function pricingPageSection(ctx: DetailContext): string | null {
  const found = sections(scrub(ctx.doc(PRICING))).filter((s) => s.id === ctx.model.id);
  if (!found.length) return null;
  need(found.length === 1, "Pricing page lists this model more than once");
  need(found[0].title === ctx.model.name, `Pricing page section is titled ${quote(found[0].title)}`);
  return bounded(found[0].body);
}

// ---- Availability -------------------------------------------------------------

/** A row of the deprecations page for exactly this ID that carries a shutdown date. */
function listedAsDeprecated(ctx: DetailContext): boolean {
  try { return deprecationRow(ctx).retires !== null; } catch { return false; }
}
function deprecationRow(ctx: DetailContext): { released: string; retires: string | null; deprecatedSection: boolean } {
  const matches: { released: string; shutdown: string; heading: string }[] = [];
  let heading = "", at = 0;
  const body = scrub(ctx.doc(DEPRECATIONS));
  const headingsUpTo = (end: number) => {
    for (const line of body.slice(at, end).split("\n")) if (line.startsWith("## ") || line.startsWith("### ")) {
      const text = line.slice(line.indexOf(" ") + 1), tag = text.lastIndexOf("{%");
      heading = clean(tag >= 0 ? text.slice(0, tag) : text);
    }
  };
  for (const table of blocks(body, "{% table", "{% /table %}")) {
    const start = body.indexOf(table.tag + table.inner, at);
    headingsUpTo(start);
    at = start + table.tag.length + table.inner.length;
    const [header, ...rows] = tableRows(bounded(table.inner)).map((cells) => cells.map(plain));
    const released = header?.indexOf(RELEASE_COLUMN) ?? -1, shutdown = header?.indexOf(SHUTDOWN_COLUMN) ?? -1;
    for (const cells of rows) if (cells[0] === "`" + ctx.model.id + "`") {
      need(released > 0 && shutdown > 0, "Deprecations table has no release or shutdown column");
      matches.push({ released: cells[released] ?? "", shutdown: cells[shutdown] ?? "", heading });
    }
  }
  need(matches.length === 1, matches.length ? "Deprecations page lists this model more than once" : "Deprecations page does not list this model");
  const [m] = matches;
  return { released: isoDate(m.released, "release date"), retires: m.shutdown === "No shutdown date announced" ? null : isoDate(m.shutdown, "shutdown date"), deprecatedSection: m.heading.startsWith("Deprecated ") };
}

// ---- Adapter -----------------------------------------------------------------

export const geminiAdapter: ProviderAdapter = {
  provider: "gemini",
  allowed(raw) {
    try {
      const url = new URL(raw);
      return url.protocol === "https:" && url.hostname === new URL(ORIGIN).hostname && !url.username && !url.password && !url.port && !url.hash && !url.search
        && !raw.includes("?") && !raw.includes("#") && ALLOWED_PATH.test(url.pathname);
    } catch { return false; }
  },
  discoveryDocuments: [LINEUP],
  discover,
  // The deprecations page only for an entry the lineup marks deprecated (see confirm).
  confirmationDocuments: (model) => (model.lifecycle === "deprecated" ? [model.url, DEPRECATIONS] : [model.url]),
  confirm(ctx): Confirmation {
    const page = modelPage(ctx);
    checkIdentity(page, ctx.model);
    // Lifecycle only from the page's own status field; any other status statement about this model holds it.
    rejectPageStatements(page, ctx.model);
    const version = versionStatus(page, ctx.model.id).lifecycle;
    // Two official documents agree that this model is deprecated: the lineup's reviewed
    // "Deprecated" value for this entry and a deprecations-page row for exactly this ID with a shutdown date.
    // The deprecations row alone states nothing.
    const lifecycle = ctx.model.lifecycle === "deprecated" && version !== "deprecated" && listedAsDeprecated(ctx) ? "deprecated" : version;
    let modelClass: ModelClass = "unknown";
    try {
      const inputs = modalities(page, "Inputs"), outputs = modalities(page, "Output");
      // The supported-data-types row is the page's own statement of type. Text in and text as
      // the only output states a general text model; outputs without text state a special-purpose
      // one. Text plus another output (a text model that also draws or speaks), or text output
      // without text input, is not decided by this row: unknown, so the model is held. Captured
      // general pages list "Text" alone; other output wording is UNVERIFIED (none captured), and
      // an output value modalities() does not recognise throws, so the type stays unknown.
      modelClass = !outputs.includes("text") ? "other" : outputs.length === 1 && inputs.includes("text") ? "chat" : "unknown";
    } catch { modelClass = "unknown"; }
    return { lifecycle, modelClass };
  },
  detailDocuments: (model) => [model.url, PRICING, DEPRECATIONS],
  identity: (ctx) => checkIdentity(modelPage(ctx), ctx.model),
  fields: {
    inputs: (ctx) => { const page = modelPage(ctx); return { value: modalities(page, "Inputs"), sourceUrl: page.url }; },
    outputs: (ctx) => { const page = modelPage(ctx); return { value: modalities(page, "Output"), sourceUrl: page.url }; },
    context(ctx) {
      const page = modelPage(ctx), found = limits(page);
      const shared = found.get(LIMIT_LABELS.shared), input = found.get(LIMIT_LABELS.input);
      need(shared !== undefined || input !== undefined, "Model page states no context window");
      need(shared === undefined || input === undefined, "Model page states both a shared and an input limit");
      return { value: shared !== undefined ? { tokens: tokens(shared, "context window"), kind: "shared" } : { tokens: tokens(input!, "input token limit"), kind: "input" }, sourceUrl: page.url };
    },
    output(ctx) {
      const page = modelPage(ctx), found = limits(page);
      const max = found.get(LIMIT_LABELS.max) ?? found.get(LIMIT_LABELS.output);
      need(max !== undefined, "Model page states no output limit");
      const long = max.length < 120 ? LONG_OUTPUT.map((said) => max.match(said)).find(Boolean) : null;
      return { value: long ? { tokens: tokens(long[1], "output limit"), extended: tokens(long[2], "long-decode limit") } : { tokens: tokens(max, "output limit") }, sourceUrl: page.url };
    },
    reasoning(ctx) {
      const page = modelPage(ctx);
      // Anchor: the capability named "Thinking" and the badge after it.
      const badges = [...bounded(row(page, ROW_CAPABILITIES)).matchAll(/\[\*\*Thinking\*\*\]\([^)\s]{0,200}\)\s{0,40}\{% badge ([^%]{0,300})\/%\}/g)].map((m) => m[1]);
      need(badges.length === 1, "Model page thinking capability missing or ambiguous");
      const type = attributes(badges[0]).get("type"), labelAt = badges[0].indexOf("label="), typeAt = badges[0].indexOf("type=");
      const label = labelAt < 0 ? undefined : badges[0].slice(labelAt + 6, typeAt > labelAt ? typeAt : undefined).trim();
      if (type === "not-supported" && !label) return { value: { levels: null, mode: "not supported", default: null }, sourceUrl: page.url };
      const levels = type === "supported" ? label?.match(/^Supported \(([^()]{1,200})\)$/)?.[1].split(",").map((v) => v.trim()) : undefined;
      need(levels?.length && levels.every((v) => /^[a-z][a-z-]{0,29}$/.test(v)), `Unrecognized thinking support: ${quote(badges[0])}`);
      return { value: { levels, mode: null, default: null }, sourceUrl: page.url };
    },
    pricing(ctx) {
      // The model's own page is the source; the shared pricing page must agree when it lists the model.
      const page = modelPage(ctx), own = pagePrices(page);
      need(own !== null, "Model page has no pricing section");
      rejectDatedPrices(page.body);
      let value = readPrices(own, ctx.model.name);
      const shared = pricingPageSection(ctx);
      if (shared !== null) {
        rejectDatedPrices(shared);
        const listed = readPrices(shared, ctx.model.name);
        need(listed.input === value.input && listed.output === value.output && JSON.stringify(uncached(listed).changes) === JSON.stringify(uncached(value).changes),
          `Model page ($${value.input} / $${value.output}) and pricing page ($${listed.input} / $${listed.output}) disagree`);
        if (cachedPrices(listed) !== cachedPrices(value)) value = uncached(value); // the two pages do not say the same: not stated
      }
      return { value, sourceUrl: page.url, alsoFrom: [PRICING] };
    },
    access(ctx) {
      const page = modelPage(ctx), own = pagePrices(page), shared = pricingPageSection(ctx);
      rejectPageStatements(page, ctx.model);
      need(own !== null || shared !== null, "No pricing section states free-tier availability");
      const read = [own, shared].filter((s): s is string => s !== null).map((s) => readAccess(s, ctx.model.name));
      need(read.every((v) => v === read[0]), "Model page and pricing page disagree on free-tier availability");
      return { value: read[0], sourceUrl: own !== null ? page.url : PRICING, alsoFrom: own !== null && shared !== null ? [PRICING] : undefined };
    },
    availability(ctx) {
      // The same reading as confirmation: the Versions line naming this exact ID, or its row in a deprecated section.
      const page = modelPage(ctx), version = versionStatus(page, ctx.model.id);
      rejectPageStatements(page, ctx.model);
      need(version.label !== null, "Model page states no single version status for this model");
      need(version.lifecycle !== "unknown", `Unrecognized version status ${quote(version.label)}`);
      const listed = deprecationRow(ctx);
      const lifecycle = listed.deprecatedSection ? "deprecated" : version.lifecycle;
      const status = lifecycle === "deprecated" ? "deprecated" : lifecycle === "ga" ? "active" : "preview";
      // The deprecations page calls its dates the earliest possible shutdown; one is a
      // retirement date only for a model stated deprecated.
      return { value: { status, releasedOn: listed.released, retiresOn: status === "deprecated" ? listed.retires : null }, sourceUrl: DEPRECATIONS, alsoFrom: [page.url] };
    },
  },
};
