// Anthropic adapter. Reads the Markdown twins of the official docs pages
// (the page URL plus ".md"): the same tables as the HTML pages, without the
// site layout, which changed on 2026-12-11 and broke the HTML parser.
//
// Nothing here names a model. Everything below that is matched literally is a
// structural anchor of the docs (a heading, a table row label, a reviewed
// sentence template); when Anthropic renames one, the named field or the whole
// discovery fails loudly instead of publishing a guess.

import { cachedPrice, readable } from "../rules";
import type { Confirmation, DetailContext, DiscoveredModel, DiscoveryResult, FieldValues, Lifecycle, ModelClass, ProviderAdapter, WatchEntry } from "../types";

const ORIGIN = "https://platform.claude.com";
const DOCS = `${ORIGIN}/docs/en`;
const LINEUP = `${DOCS}/models/overview.md`;
const EFFORT = `${DOCS}/build-with-claude/effort.md`;
const PDF = `${DOCS}/build-with-claude/pdf-support.md`;
/** The lineup, each model's own page, and the two pages the extractors read; each as page or Markdown twin. */
const PATHS = /^\/docs\/en\/(?:models\/(?:[a-z0-9]+(?:-[a-z0-9]+)*\/)?overview|build-with-claude\/(?:effort|pdf-support))(?:\.md)?$/;

// Lineup page anchors. Renaming the heading or a row label fails discovery as a whole.
const LATEST = "Latest models";
const ALL = "All models";
const ROW_ID = "Claude API ID";
const ROW_PAGE = "Model page";
const ROW_DESCRIPTION = "Description";
/** The provider's own platform: its row of a model page's "Model IDs" table. */
const FIRST_PARTY = "Claude API";
/** The lineup section's own statement that its models are general text models. Without it every entry is "unknown". */
const TEXT_MODELS = /(?:^|\.\s)All current models support text\b[^.\n]{0,200}\btext output\b/m;
/** A retirement commitment with no date set. It is not a retirement date, and not a statement of availability. */
const NO_RETIREMENT = /^Not sooner than [A-Z][a-z]+ \d{1,2}, \d{4}$/;
/** The reviewed wording of a model page's own Status cell for a generally available model. */
/** The reviewed rows of a model page's Availability table. "Platforms" may mark one platform, which says nothing about the model. */
const AVAILABILITY_ROWS = ["Status", "Released", "Retirement", "Platforms"];
// Status wording. Only a model's own status slot states its lifecycle, and only
// in a closed set of reviewed exact values. Everything else (callouts, notes,
// banners, prose, free text in the lineup) can at most hold the model for a
// person, and only when it states this model's own status or access.

/** The Status cell of a model page's Availability table: the one place the page states its lifecycle. */
const STATUS_VALUES: Readonly<Record<string, Lifecycle>> = { "Active": "ga", "Active (latest)": "ga", "Deprecated": "deprecated", "Retired": "deprecated", "Preview": "preview", "Research preview": "preview", "Limited availability": "preview" };
/** A status or availability row of the lineup table, if Anthropic adds one: reviewed exact values (null: states nothing negative). */
const LINEUP_STATUS_ROWS = ["Availability", "Status"];
const LINEUP_STATUS_VALUES: Readonly<Record<string, Lifecycle | null>> = { "Generally available": null, "Available": null, "Active": null, "Limited availability": "preview", "Preview": "preview", "Research preview": "preview", "Deprecated": "deprecated", "Retired": "deprecated" };
/** Reviewed notes after a model ID in the lineup table. */
const ID_NOTES = ["(latest)"];
/** Lifecycle or access words in a lineup name or description. Ordinary words ("modernizing legacy code") are not listed. */
const FLAGGED = /\b(?:preview|beta|experimental|deprecated|retired|retiring|shut ?down|end of life|limited (?:availability|access|release)|early access|waitlist|invite[- ]only|by invitation|(?:approved|verified|select) (?:organi[sz]ations?|customers|partners)|verification programs?)\b/i;
/**
 * Who an access restriction names: people or organizations, not a quantity. "is
 * limited to approved organizations" restricts the model; "is limited to 128K
 * output tokens" or "to one image per request" limits a feature.
 */
const HOLDERS = String.raw`(?:(?:a |an )?(?:small |select(?:ed)? |approved |verified |allowlisted |invited |eligible |enterprise |trusted |early |existing |paying )*(?:group of |set of )?)?(?:organi[sz]ations|customers|users|partners|developers|accounts|teams|testers|subscribers)\b`;
/**
 * A restriction needs a limiting word applied to who may use the model: "only",
 * "limited to", "restricted to". "Available to customers on the Claude API" is
 * launch copy, not a restriction.
 */
const ACCESS = String.raw`(?:(?:available|offered) only (?:to|for)|only (?:available|offered) (?:to|for)|limited to|restricted to) ${HOLDERS}`;
/** "available to <holders>" restricts only when the holders carry a limiting word (checked in code). */
const OPEN_ACCESS = new RegExp(String.raw`^\s*(?:is|are)(?: (?:currently|now|still))? (?:available|offered) (?:to|for) (${HOLDERS})`, "i");
const LIMITING = /\b(?:small|select(?:ed)?|approved|verified|allowlisted|invited|trusted)\b/i;
const LIFECYCLE = String.raw`(?:public |private |limited |closed |research |early )?(?:preview|beta)\b`;
/** After the subject of a sentence: a status or access predicate. */
const STATUS_PREDICATE = new RegExp(String.raw`^\s*(?:(?:is|are)(?: (?:currently|now|still|only))? (?:in (?:a )?${LIFECYCLE}|(?:available|offered|released) (?:in|as)(?: an?)? ${LIFECYCLE}|${ACCESS}|deprecated\b|retired\b|experimental\b|being retired\b|(?:available )?by (?:invitation|application)\b)|will be (?:retired|deprecated|shut down)\b|requires? (?:approval|an? approved)\b|offers? (?:[\w’' ,]{1,60} )?only (?:to|for) ${HOLDERS})`, "i");
/** Sentences with no subject that state access or a preview on a model's own page. */
const SUBJECTLESS_STATEMENT = new RegExp(String.raw`^(?:${ACCESS}|(?:available|released) (?:in|as)(?: an?)? ${LIFECYCLE}|requires approval\b|to request access\b|access (?:is )?by (?:invitation|application)\b)`, "i");
/** Subjects that mean "this model" on its own page. */
const PAGE_SUBJECTS = /^(?:it|this model|the model|access(?: to (?:it|this model))?)\b/i;
/**
 * Sections of a model page about the model itself. A sentence without the
 * model's name or ID ("It is ...", "To request access ...") counts only there,
 * or before the first heading: elsewhere it can be about another model the page mentions.
 */
const OWN_SECTIONS = ["Overview", "Good to know"];
/** The reviewed page banner labels, e.g. "**Latest.** Released <date>." */
const BANNER_LABELS = ["Latest."];
/** The path of a model page on the docs site (layout anchor). */
const MODEL_PAGE = /^\/docs\/en\/models\/[a-z0-9]+(?:-[a-z0-9]+)*\/overview$/;

/** A currency amount, and a calendar date: a sentence with both announces a price change. */
const CURRENCY = /[$€£¥] ?\d|\bUSD\b/;
const CALENDAR = /\b(?:January|February|March|April|May|June|July|August|September|October|November|December) \d{1,2}, \d{4}\b|\b\d{4}-\d{2}-\d{2}\b/;

// Model page anchors: "## Specifications", then one two-column table per subsection.
const SPECIFICATIONS = "Specifications";
const PRICE_ROWS = ["Input", "Output", "5m cache write", "1h cache write", "Batch API"];
/** The price of text read again. The only price row that may be missing or unreadable: the other prices stand without it. */
const CACHE_READ = "Cache read";
const PRICE_LIST_LINE = /^\[Full price list\]\([^)\s]+\)$/;
const NUMBERS = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];

const hasOwn = (record: object, key: string) => Object.prototype.hasOwnProperty.call(record, key);
function need(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(message); }
const short = (raw: string) => raw.slice(0, 400).replace(/\s+/g, " ").trim().slice(0, 80);
const md = (pageUrl: string) => (pageUrl.endsWith(".md") ? pageUrl : `${pageUrl}.md`);
/** The human-readable page of a fetched Markdown twin, as cited next to a value. */
const pageOf = (mdUrl: string) => mdUrl.replace(/\.md$/, "");

// Every parser below is linear in the size of the document: the pages are
// untrusted and up to the fetch limit, so no pattern may backtrack over them.

const HIDDEN: readonly (readonly [open: string, close: string])[] = [["<!--", "-->"], ["<script", "</script"], ["<style", "</style"]];
/** Drop comments, scripts and styles; one alone on its line takes the line with it. An unclosed one hides the rest. */
function unhidden(s: string): string {
  const lower = s.toLowerCase(), next = HIDDEN.map(() => -2), out: string[] = [];
  let i = 0, lineOpen = false;
  for (;;) {
    let at = -1, k = -1;
    for (let j = 0; j < HIDDEN.length; j++) {
      if (next[j] !== -1 && next[j] < i) next[j] = lower.indexOf(HIDDEN[j][0], i);
      if (next[j] >= 0 && (at < 0 || next[j] < at)) { at = next[j]; k = j; }
    }
    if (at < 0) { out.push(s.slice(i)); break; }
    let back = at;
    while (back > i && (s[back - 1] === " " || s[back - 1] === "\t")) back--;
    const blankBefore = back > i ? s[back - 1] === "\n" : !lineOpen;
    const close = lower.indexOf(HIDDEN[k][1], at + HIDDEN[k][0].length);
    const end = close < 0 ? -1 : HIDDEN[k][1] === "-->" ? close + 3 : lower.indexOf(">", close) + 1;
    if (end <= 0) { out.push(s.slice(i, at)); break; }
    let after = end;
    while (after < s.length && (s[after] === " " || s[after] === "\t")) after++;
    if (blankBefore && (after === s.length || s[after] === "\n")) {
      out.push(s.slice(i, back)); i = Math.min(after + 1, s.length); lineOpen = false;
    } else {
      out.push(s.slice(i, at)); i = end; lineOpen = true;
    }
  }
  return out.join("");
}
/** Drop fenced code blocks, line by line. An unclosed fence hides the rest. */
function unfenced(s: string): string {
  const kept: string[] = [];
  let fence: string | null = null;
  for (const line of s.split("\n")) {
    const mark = /^(\x60{3,}|~{3,})/.exec(line)?.[1];
    if (fence !== null) { if (mark && mark[0] === fence[0] && mark.length >= fence.length && !line.slice(mark.length).trim()) fence = null; continue; }
    if (mark) { fence = mark; continue; }
    kept.push(line);
  }
  return kept.join("\n");
}
const seenBodies: [string, string][] = [];
/** What a reader of the rendered page sees: no comments, code samples, scripts or styles. */
function visible(body: string): string {
  const hit = seenBodies.find(([raw]) => raw === body);
  if (hit) return hit[1];
  const result = unfenced(unhidden(body.includes("\r") ? body.replace(/\r\n?/g, "\n") : body));
  seenBodies.unshift([body, result]);
  seenBodies.length = Math.min(seenBodies.length, 6);
  return result;
}
/** Replace each "[label](target)" with its label, as the old pattern did, in one pass. */
function unlinked(s: string): string {
  const parts: string[] = [];
  let start = 0, i = 0, bracket = -2, paren = -2;
  for (;;) {
    const open = s.indexOf("[", i);
    if (open < 0) break;
    i = open + 1;
    if (bracket !== -1 && bracket <= open) bracket = s.indexOf("]", open + 1);
    if (bracket < 0) break; // no "]" left: no further link can close
    if (s[bracket + 1] !== "(") continue;
    if (paren !== -1 && paren < bracket + 2) paren = s.indexOf(")", bracket + 2);
    if (paren < 0) break; // no ")" left: no further link can close
    parts.push(s.slice(start, open), s.slice(open + 1, bracket));
    start = i = paren + 1;
  }
  return parts.length ? parts.join("") + s.slice(start) : s;
}
/** Plain text of a cell or line. Only whitespace that is not already a single space is rewritten, to keep large inputs cheap. */
const text = (raw: string) => unlinked(raw).replace(/\\(.)/g, "$1").replace(/\s{2,}|[^\S ]/g, " ").trim();
const code = (cell: string) => cell.match(/^\x60([^\x60\s]+)\x60$/)?.[1];
const link = (cell: string) => { const m = cell.match(/^\[([^\]]+)\]\(([^)\s]+)\)(.*)$/); return m ? { label: text(m[1]), url: m[2], rest: text(m[3]) } : null; };
/** "Name (note)" -> name and note: the note runs from the first "(" to a final ")". */
const annotated = (raw: string) => {
  const at = raw.indexOf("(");
  return at > 0 && raw.endsWith(")") && raw.length - at > 2 ? { label: raw.slice(0, at).trimEnd(), note: raw.slice(at + 1, -1) } : { label: raw, note: "" };
};
const absolute = (href: string) => { try { return new URL(href, ORIGIN).href; } catch { return null; } };

/** "## Title" -> level and title, scanned by hand. */
function heading(line: string): { level: number; title: string } | null {
  let level = 0;
  while (level < 7 && line[level] === "#") level++;
  if (level < 1 || level > 6 || (line[level] !== " " && line[level] !== "\t")) return null;
  let end = line.length;
  while (end > level && (line[end - 1] === " " || line[end - 1] === "\t" || line[end - 1] === "#")) end--;
  const title = line.slice(level, end).trim();
  return title ? { level, title } : null;
}
interface Outline { lines: string[]; heads: { line: number; level: number; title: string }[] }
const outlines: [string, Outline][] = [];
/** Lines and headings of a block, computed once per block: extractors ask for sections many times. */
function outline(body: string): Outline {
  const hit = outlines.find(([raw]) => raw === body);
  if (hit) return hit[1];
  const lines = body.split("\n"), heads: Outline["heads"] = [];
  lines.forEach((line, i) => { const h = line[0] === "#" ? heading(line) : null; if (h) heads.push({ line: i, level: h.level, title: text(h.title) }); });
  const result = { lines, heads };
  outlines.unshift([body, result]);
  outlines.length = Math.min(outlines.length, 8);
  return result;
}
/** The body of the one heading of this level and title, up to the next heading of the same or a higher level. */
function section(body: string, level: number, title: string): string | null {
  const { lines, heads } = outline(body);
  const at = heads.filter((h) => h.level === level && h.title === title);
  if (!at.length) return null;
  need(at.length === 1, `Section repeated: ${title}`);
  const next = heads.find((h) => h.line > at[0].line && h.level <= level);
  return lines.slice(at[0].line + 1, next ? next.line : lines.length).join("\n");
}
const required = (body: string, level: number, title: string, what: string) => { const s = section(body, level, title); need(s !== null, `${what} section missing: ${title}`); return s; };

const pipes = (line: string) => { const t = line.trim(); return t.length >= 2 && t[0] === "|" && t[t.length - 1] === "|" ? t : null; };
const cells = (line: string) => line.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => c.trim());
const isRow = (line: string) => pipes(line) !== null;
const isRule = (line: string) => { const t = pipes(line); return t !== null && t.slice(1, -1).split("|").every((c) => /^\s*:?-+:?\s*$/.test(c)); };
interface Table { header: string[]; rows: string[][]; lines: [number, number] }
const tableCache: [string, Table[]][] = [];
/** Pipe tables of a block: a header line, a rule line, then contiguous rows. Computed once per block. */
function tables(block: string): Table[] {
  const hit = tableCache.find(([raw]) => raw === block);
  if (hit) return hit[1];
  const result = findTables(block);
  tableCache.unshift([block, result]);
  tableCache.length = Math.min(tableCache.length, 8);
  return result;
}
function findTables(block: string): Table[] {
  const lines = block.split("\n"), found: Table[] = [];
  for (let i = 0; i + 1 < lines.length; i++) {
    if (!isRow(lines[i]) || !isRule(lines[i + 1])) continue;
    let end = i + 2;
    while (end < lines.length && isRow(lines[end])) end++;
    found.push({ header: cells(lines[i]), rows: lines.slice(i + 2, end).map(cells), lines: [i, end] });
    i = end - 1;
  }
  return found;
}
/** Lines of a block outside its tables and headings. */
const prose = (block: string) => { const skip = new Set(tables(block).flatMap((t) => Array.from({ length: t.lines[1] - t.lines[0] }, (_, k) => t.lines[0] + k)));
  return block.split("\n").filter((line, i) => !skip.has(i) && line.trim() && !/^#{1,6}\s/.test(line)).map((line) => line.trim()); };

// ---- Discovery --------------------------------------------------------------

/** The all-models table's own annotations, exact reviewed values; anything else is undecided. */
function annotationStatus(note: string): Lifecycle | "undecided" {
  const n = note.toLowerCase();
  return n === "limited availability" ? "preview" : n === "deprecated" || n === "retired" || /^retired, except on [^()]+(?:\([^()]*\)[^()]*)*$/.test(n) ? "deprecated" : "undecided";
}
/** "(note)" after a link, or "Name (note)" in a plain cell. */
const noteOf = (rest: string) => (rest.startsWith("(") && rest.endsWith(")") ? rest.slice(1, -1) : annotated(rest).note || rest);

/**
 * Whether a sentence states this model's own status or access: its subject is
 * the model (name or ID) or the page's own subject ("It", "This model",
 * "Access"), followed by a status predicate. A statement about another model,
 * a feature or a parameter is nothing.
 */
/**
 * A status or limit scoped to a named platform or product ("in beta on <platform>",
 * "when used in <product>") is about that platform, not the model's general
 * availability. The provider's own API is not such a scope. Applies to preview and access
 * statements only.
 */
const SCOPE = new RegExp(String.raw`^(?:[^.]{0,200}?\bwhen used (?:in|on|with|through)\b| (?:on|through|via) (?!(?:the )?${FIRST_PARTY}\b)(?:the )?(?:[A-Z]|[a-z0-9-]+\.[a-z]{2,}\b))`);

function statesOwnStatus(raw: string, model: { id: string; name: string }, ownSection: boolean): boolean {
  const s = raw.replace(/^[*\-•]\s+/, "").replace(/^[A-Z][\w ]{0,30}:\s+/, "");
  const predicate = (rest: string) => {
    const stated = STATUS_PREDICATE.exec(rest) ?? OPEN_ACCESS.exec(rest);
    if (!stated || (stated.length > 1 && !LIMITING.test(stated[1]))) return false;
    // A retirement or deprecation counts whatever follows it ("on March 1, 2027").
    return /retir|deprecat|shut down/i.test(stated[0]) || !SCOPE.test(rest.slice(stated.index + stated[0].length));
  };
  for (const name of [model.name, model.id, `\`${model.id}\``]) {
    for (const subject of [name, `Access to ${name}`]) if (s.startsWith(subject) && predicate(s.slice(subject.length))) return true;
  }
  if (!ownSection) return false;
  const subjectless = SUBJECTLESS_STATEMENT.exec(s);
  if (subjectless) return !SCOPE.test(s.slice(subjectless[0].length));
  const own = PAGE_SUBJECTS.exec(s);
  return own !== null && predicate(s.slice(own[0].length));
}
/** Every href="..." (or href={"..."}) of a line's components, in one pass. */
function hrefsIn(line: string): { label: string; href: string }[] {
  const found: { label: string; href: string }[] = [];
  for (let i = line.indexOf("href="); i >= 0; i = line.indexOf("href=", i)) {
    let start = i + 5;
    if (line[start] === "{") start++;
    const quote = line[start];
    i = start + 1;
    if (quote !== '"' && quote !== "'") continue;
    const end = line.indexOf(quote, start + 1);
    if (end < 0) break;
    found.push({ label: "", href: line.slice(start + 1, end) });
    i = end + 1;
  }
  return found;
}
/** Every "[label](target)" of a text, in one pass. */
function linksIn(s: string): { label: string; href: string }[] {
  const found: { label: string; href: string }[] = [];
  let i = 0, bracket = -2, paren = -2;
  for (;;) {
    const open = s.indexOf("[", i);
    if (open < 0) return found;
    i = open + 1;
    if (bracket !== -1 && bracket <= open) bracket = s.indexOf("]", open + 1);
    if (bracket < 0) return found;
    if (s[bracket + 1] !== "(") continue;
    if (paren !== -1 && paren < bracket + 2) paren = s.indexOf(")", bracket + 2);
    if (paren < 0) return found;
    found.push({ label: text(s.slice(open + 1, bracket)), href: s.slice(bracket + 2, paren).trim() });
    i = paren + 1;
  }
}

/**
 * The rows of the all-models table that belong to this lineup entry, matched by
 * link (absolute or relative, with or without ".md") or by the exact name, since
 * the table carries no IDs. null when the section or its table is missing. The
 * table is indexed once per document, so each lookup is constant time.
 */
function allModelsRows(body: string, model: { name: string; url: string }): { note: string }[] | null {
  const index = allModelsIndex(body);
  if (!index) return null;
  return [...new Set([...(index.get(`name:${model.name}`) ?? []), ...(index.get(`url:${model.url}`) ?? [])])];
}
const indexes: [string, Map<string, { note: string }[]> | null][] = [];
function allModelsIndex(body: string): Map<string, { note: string }[]> | null {
  const hit = indexes.find(([raw]) => raw === body);
  if (hit) return hit[1];
  const block = section(body, 2, ALL);
  const found = block === null ? [] : tables(block);
  let index: Map<string, { note: string }[]> | null = null;
  if (found.length) {
    index = new Map();
    for (const r of found.flatMap((t) => t.rows)) {
      const l = link(unbold(r[0])), plain = l ? null : annotated(text(r[0]));
      const entry = { note: l ? (l.rest ? noteOf(l.rest) : "") : plain!.note };
      const url = l ? pageUrl(l.url) : null;
      for (const key of [`name:${l ? l.label : plain!.label}`, ...(url ? [`url:${url}`] : [])]) {
        const list = index.get(key);
        if (list) list.push(entry); else index.set(key, [entry]);
      }
    }
  }
  indexes.unshift([body, index]);
  indexes.length = Math.min(indexes.length, 4);
  return index;
}
const unbold = (cell: string) => { const t = cell.trim(); return (t.startsWith("**") && t.endsWith("**")) || (t.startsWith("__") && t.endsWith("__")) ? t.slice(2, -2) : t; };
/** A link target as the model's page URL: absolute, without query, fragment or the ".md" of the Markdown twin. */
const pageUrl = (href: string) => { const url = absolute(href); if (!url) return null; const u = new URL(url); u.hash = ""; u.search = ""; return u.href.replace(/\.md$/, ""); };

function discover(doc: (url: string) => string | null, seenAt: string): DiscoveryResult {
  const raw = doc(LINEUP);
  need(raw, "Lineup document missing");
  const body = visible(raw);
  const latest = required(body, 2, LATEST, "Lineup");
  const candidates = tables(latest).filter((t) => t.rows.some((r) => text(r[0]) === ROW_ID));
  need(candidates.length === 1, `Lineup table missing or ambiguous (${candidates.length} tables with a "${ROW_ID}" row)`);
  const { header, rows } = candidates[0];
  need(header.length >= 2 && rows.every((r) => r.length === header.length), "Lineup table has ragged rows");
  const row = (label: string) => { const found = rows.filter((r) => text(r[0]) === label); need(found.length <= 1, `Lineup row repeated: ${label}`); return found[0]; };
  const ids = row(ROW_ID), pages = row(ROW_PAGE), descriptions = row(ROW_DESCRIPTION);
  const statusRows = LINEUP_STATUS_ROWS.map(row).filter((r): r is string[] => r !== undefined);
  need(ids, `Lineup row missing: ${ROW_ID}`);
  need(pages, `Lineup row missing: ${ROW_PAGE}`);
  const textModels = TEXT_MODELS.test(prose(latest).join("\n"));
  const evidence = [{ kind: "docs-lineup" as const, url: LINEUP, seenAt }];
  const models: DiscoveredModel[] = [], watch: WatchEntry[] = [];
  // Every column is a lineup entry. One that cannot be read is held, never dropped.
  for (let i = 1; i < header.length; i++) {
    const position = i - 1, columnTitle = text(header[i]), { label: name, note } = annotated(columnTitle);
    const idCell = /^\x60([^\x60\s]+)\x60(.*)$/.exec(ids[i].trim()), id = idCell?.[1], idNote = text(idCell?.[2] ?? "");
    const page = link(unbold(pages[i]));
    const url = page ? pageUrl(page.url) ?? "" : "";
    if (!id) { watch.push({ id: text(ids[i]).slice(0, 100) || `column-${i}`, name: name.slice(0, 120) || null, evidence, reason: `Unrecognized model ID cell: ${short(ids[i])}`, position, ...(url ? { url } : {}) }); continue; }
    const tagline = descriptions ? text(descriptions[i]) || null : null;
    const doubts: string[] = [];
    if (!page) doubts.push(`unrecognized model page cell: ${short(pages[i])}`);
    else {
      if (page.label !== name) doubts.push(`model page link label "${short(page.label)}" differs from the column title`);
      if (page.rest) doubts.push(`note after the model page link: ${short(page.rest)}`);
    }
    if (idNote && !ID_NOTES.includes(idNote)) doubts.push(`note after the model ID: ${short(idNote)}`);
    if (note) doubts.push(`note in the column title: ${short(note)}`);
    else if (FLAGGED.test(name)) doubts.push(`status wording in the name: ${short(name)}`);
    if (tagline && FLAGGED.test(tagline)) doubts.push(`status wording in the description: ${short(tagline)}`);
    // Listing alone never states general availability: the model's own page must (see confirm).
    // An entry the all-models table does not list cannot be checked for its notes and states nothing.
    const listed = allModelsRows(body, { name, url });
    let lifecycle: Lifecycle = "unknown";
    const state = (read: Lifecycle | null) => { if (read && lifecycle !== "deprecated") lifecycle = read; };
    for (const r of statusRows) {
      const v = text(r[i]);
      if (!v) continue;
      if (hasOwn(LINEUP_STATUS_VALUES, v)) state(LINEUP_STATUS_VALUES[v]);
      else doubts.push(`unreviewed value in the lineup's ${text(r[0])} row: ${short(v)}`);
    }
    for (const { note: rowNote } of listed ?? []) {
      if (!rowNote) continue;
      const read = annotationStatus(rowNote);
      if (read === "undecided") doubts.push(`unreviewed note in the all-models table: ${short(rowNote)}`);
      else state(read);
    }
    const known = listed !== null && listed.length > 0;
    models.push({ id, name, tagline, url, position, lifecycle, modelClass: known && textModels ? "chat" : "unknown", releasedOn: null, evidence, ...(doubts.length ? { undecided: doubts.join("; ").slice(0, 280) } : {}) });
  }
  // A model page linked from the lineup section that is not a column of the table is a
  // lineup entry this code cannot read: held, not dropped. Links outside the section (the
  // page introduction) are not lineup entries, and neither is a link to a model the page
  // files in its all-models table: that is an older model, catalogued, not a new one.
  const [tableStart, tableEnd] = candidates[0].lines;
  // Positions: strictly before the first column above the table, strictly after the last one below it.
  const around = latest.split("\n").flatMap((l, k) => (k >= tableStart && k < tableEnd ? [] : [[l, k < tableStart ? -1 : header.length - 1] as [string, number]]));
  const known = new Set(models.flatMap((m) => [m.url, m.name]));
  const catalogued = allModelsIndex(body);
  for (const [line, position] of around) {
    // Markdown links and the href of a component (<Card href="...">) both link a page.
    const found = [...(line.includes("](") ? linksIn(line) : []), ...(line.includes("href=") ? hrefsIn(line) : [])];
    for (const l of found) {
      const url = pageUrl(l.href);
      if (!url || !MODEL_PAGE.test(new URL(url).pathname) || known.has(url) || (l.label && known.has(l.label))) continue;
      if (catalogued?.has(`url:${url}`) || (l.label && catalogued?.has(`name:${l.label}`))) continue;
      known.add(url);
      watch.push({ id: url.split("/").at(-2)!.slice(0, 100), name: l.label.slice(0, 120) || null, evidence, reason: "A model page linked from the lineup section is not a column of the lineup table", position, url });
    }
  }
  need(models.length || watch.length, "Lineup table lists no models");
  return { models, watch };
}

// ---- Model page -------------------------------------------------------------

/** One two-column table under "## Specifications" > "### <title>", and the lines around it. A repeated row fails the table, except the optional one, which then states nothing. */
function specification(ctx: DetailContext, title: string, columns = "Feature|Value", optional?: string): { rows: Map<string, string>; extra: string[] } {
  const body = visible(ctx.doc(md(ctx.model.url)));
  const block = required(required(body, 2, SPECIFICATIONS, "Model page"), 3, title, "Specifications");
  const found = tables(block);
  need(found.length === 1, `${title} table missing or ambiguous`);
  need(found[0].header.map(text).join("|") === columns, `Unrecognized ${title} table header: ${short(found[0].header.join(" | "))}`);
  const rows = new Map<string, string>();
  for (const r of found[0].rows) {
    need(r.length === 2, `Unrecognized ${title} row: ${short(r.join(" | "))}`);
    const label = text(r[0]);
    need(!rows.has(label) || label === optional, `${title} row repeated: ${short(label)}`);
    rows.set(label, rows.has(label) ? "" : r[1]);
  }
  return { rows, extra: prose(block) };
}
const only = (spec: { extra: string[] }, title: string, allowed: RegExp[] = []) => {
  const odd = spec.extra.find((line) => !allowed.some((re) => re.test(line)));
  need(odd === undefined, `Unrecognized line in ${title}: ${short(odd ?? "")}`);
};
const value = (spec: { rows: Map<string, string> }, label: string) => { const v = spec.rows.get(label); need(v !== undefined && text(v), `Specification missing: ${label}`); return v; };

/** The summary line under the tagline: "Context window: ... · Max output: ... · Input pricing: ...". */
function summary(ctx: DetailContext): Map<string, string> {
  const body = visible(ctx.doc(md(ctx.model.url)));
  const lines = body.split("\n").filter((l) => /^Context window: .+ · /.test(l));
  need(lines.length <= 1, "Summary line repeated");
  return new Map((lines[0] ?? "").split(" · ").filter(Boolean).map((part) => { const at = part.indexOf(": "); need(at > 0, `Unrecognized summary item: ${short(part)}`); return [part.slice(0, at), part.slice(at + 2).trim()] as [string, string]; }));
}

function tokens(raw: string, what: string): number {
  const m = text(raw).match(/^([\d,]+(?:\.\d+)?) ?([KM])? tokens$/i);
  need(m, `Unrecognized ${what}: ${short(raw)}`);
  return Math.round(Number(m[1].replaceAll(",", "")) * ({ k: 1e3, m: 1e6 }[m[2]?.toLowerCase() as "k" | "m"] ?? 1));
}
function modalities(raw: string, what: string): FieldValues["inputs"] {
  const parts = text(raw).toLowerCase().replace(/\band\b/g, ",").split(/[,/]/).map((p) => p.trim().replace(/^(image|video|pdf)s$/, "$1")).filter(Boolean);
  const odd = parts.find((p) => !["text", "image", "audio", "video", "pdf"].includes(p));
  need(parts.length && odd === undefined, `Unrecognized ${what} modality: ${short(raw)}`);
  return [...new Set(parts)] as FieldValues["inputs"];
}
function io(ctx: DetailContext): [string, string] {
  const parts = text(value(specification(ctx, "Capabilities"), "Input → output")).split("→");
  need(parts.length === 2, `Unrecognized input/output line: ${short(parts.join("→"))}`);
  return [parts[0], parts[1]];
}

const DATE = /^([A-Z][a-z]+) (\d{1,2}), (\d{4})$/;
function isoDate(raw: string, what: string): string {
  const m = text(raw).match(DATE), date = m ? new Date(`${m[1]} ${m[2]}, ${m[3]} 00:00:00 UTC`) : null;
  need(date && Number.isFinite(date.getTime()), `Unrecognized ${what}: ${short(raw)}`);
  const iso = date.toISOString().slice(0, 10);
  need(Number(iso.slice(8)) === Number(m![2]), `Invalid ${what}: ${short(raw)}`);
  return iso;
}

function statusOf(spec: { rows: Map<string, string> }): FieldValues["availability"]["status"] {
  const status = text(value(spec, "Status"));
  need(hasOwn(STATUS_VALUES, status), `Unrecognized status: ${short(status)}`);
  const state = STATUS_VALUES[status];
  return state === "ga" ? "active" : state === "unknown" ? "preview" : state;
}
function availability(ctx: DetailContext): FieldValues["availability"] {
  const spec = specification(ctx, "Availability");
  const state = statusOf(spec);
  const releasedOn = isoDate(value(spec, "Released"), "release date");
  const retirement = text(value(spec, "Retirement"));
  // "Not sooner than <date>" is a commitment, not a retirement date.
  const retiresOn = NO_RETIREMENT.test(retirement) ? null : state === "deprecated" && DATE.test(retirement) ? isoDate(retirement, "retirement date") : undefined;
  need(retiresOn !== undefined, `Unrecognized retirement: ${short(retirement)}`);
  // The line under the title repeats the release date; the two must agree.
  const banner = visible(ctx.doc(md(ctx.model.url))).match(/^\*\*[^*\n]+\*\* Released ([^.\n]+)\.$/m);
  if (banner) need(isoDate(banner[1], "release date") === releasedOn, "Release dates on the page disagree");
  ownStatements(ctx);
  return { status: state, releasedOn, retiresOn };
}

// ---- Pricing ----------------------------------------------------------------

interface Rate { low: number; high?: number; above?: number }
const DOLLARS = String.raw`\$(\d+(?:\.\d+)?) \/ MTok`;
function rate(label: string, raw: string): Rate {
  const t = text(raw), flat = t.match(new RegExp(`^${DOLLARS}$`));
  if (flat) return { low: Number(flat[1]) };
  // Two tiers by prompt length, each stated in dollars.
  const tiered = t.match(new RegExp(`^${DOLLARS} for prompts up to ([\\d,]+) tokens; ${DOLLARS} for prompts over \\2 tokens$`));
  need(tiered, `Unrecognized price for ${label}: ${short(t)}`);
  return { low: Number(tiered[1]), above: Number(tiered[2].replaceAll(",", "")), high: Number(tiered[3]) };
}
/** Ported from the reviewed parser: a sentence that talks about money with a condition is unreviewed pricing. */
function rejectPriceConditions(lines: string[]) {
  const money = /\$|\b(?:prices?|pricing|rates?|costs?|surcharge|billed|charges?)\b/i;
  const conditional = /\b(?:above|over|exceed\w*|more than|long.context|introductory|until|through|starting|effective|double\w*|triple\w*|surcharge|additional|extra)\b|(?<![\d.])\d+(?:\.\d+)? ?[×x]/i;
  for (const sentence of lines.map((l) => text(l.replace(/<[^<>]*>/g, " "))).flatMap((l) => l.split(/(?<=[.!?])\s+/))) {
    need(!(money.test(sentence) && conditional.test(sentence)), `Unrecognized pricing condition: ${short(sentence)}`);
  }
}

function pricing(ctx: DetailContext): FieldValues["pricing"] {
  const spec = specification(ctx, "Pricing", undefined, CACHE_READ);
  only(spec, "Pricing", [PRICE_LIST_LINE]);
  for (const label of spec.rows.keys()) need(PRICE_ROWS.includes(label) || label === CACHE_READ, `Unrecognized pricing row: ${short(label)}`);
  for (const label of PRICE_ROWS) value(spec, label);
  need(/^\d+% discount on input and output$/.test(text(value(spec, "Batch API"))), `Unrecognized batch pricing: ${short(value(spec, "Batch API"))}`);
  const rates = PRICE_ROWS.filter((l) => l !== "Batch API").map((l) => rate(l, value(spec, l)));
  const [input, output] = rates;
  // Either every rate is tiered at the same prompt length, or none is.
  const above = new Set(rates.map((r) => r.above));
  need(above.size === 1, "Pricing tiers disagree across rows");
  const tierAbove = input.above;
  // Stated, readable and with the same tiers as the price of new text, or left out.
  const read = readable(() => rate(CACHE_READ, value(spec, CACHE_READ))), cached = read && read.above === tierAbove ? read : undefined;
  // Model-page prose outside the tables must not qualify the rates.
  const page = visible(ctx.doc(md(ctx.model.url)));
  rejectPriceConditions(prose(page));
  // Nothing in Specifications but the reviewed price table may state an amount,
  // and no sentence anywhere may tie an amount to a date (an announced change).
  let inPricing = false;
  for (const line of required(page, 2, SPECIFICATIONS, "Model page").split("\n")) {
    const h = line[0] === "#" ? heading(line) : null;
    if (h) { inPricing = h.level === 3 && text(h.title) === "Pricing"; continue; }
    if ((inPricing && isRow(line)) || PRICE_LIST_LINE.test(line.trim())) continue;
    need(!CURRENCY.test(line), `Unrecognized price statement: ${short(text(line))}`);
  }
  for (const sentence of prose(page).flatMap((l) => text(l).split(/(?<=[.!?])\s+/))) {
    need(!(CURRENCY.test(sentence) && CALENDAR.test(sentence)), `Unrecognized price change: ${short(sentence)}`);
  }
  const glance = summary(ctx);
  for (const [shown, r] of [["Input pricing", input], ["Output pricing", output]] as const) {
    const s = glance.get(shown);
    if (s === undefined) continue;
    const m = text(s).match(new RegExp(`^(From )?${DOLLARS}$`));
    need(m && Number(m[2]) === r.low && Boolean(m[1]) === (tierAbove !== undefined), `Summary and specification prices differ: ${short(s)}`);
  }
  const base = "Caching, batch processing, tools and cloud-platform rates are separate.";
  if (tierAbove === undefined) return { input: input.low, output: output.low, ...cachedPrice(cached?.low, input.low), changes: [], note: `Standard Claude API token rates. ${base}` };
  const n = tierAbove.toLocaleString("en-US");
  return {
    input: input.low, output: output.low, ...cachedPrice(cached?.low, input.low), startingAt: true, changes: [],
    longContext: { above: tierAbove, input: input.high!, output: output.high!, ...cachedPrice(cached?.high, input.high!) },
    note: `Standard Claude API token rates for prompts up to ${n} tokens; prompts over ${n} tokens are billed at the higher stated rates. ${base}`,
  };
}

// ---- Auxiliary pages --------------------------------------------------------

/** "All active models support PDF processing." on the PDF-support page; the link on "active models" is optional. */
const PDF_RULE = /^All (?:\[active models\]\([^)\s]*\)|active models) support PDF processing\.$/m;

function effortLevels(ctx: DetailContext): string[] | null {
  const body = visible(ctx.doc(EFFORT));
  const table = tables(required(body, 3, "Effort levels", "Effort page"));
  need(table.length === 1 && text(table[0].header[0]) === "Level", "Effort levels table missing or ambiguous");
  const levels = table[0].rows.map((r) => code(r[0]));
  need(levels.length && levels.every(Boolean), "Unrecognized effort level row");
  const name = ctx.model.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const said = [...text(body).matchAll(new RegExp(`(?:^|[^\\w.])${name} supports ([^.]{0,300})\\.`, "g"))].map((m) => m[1]);
  if (!said.length) return null; // the page says nothing about this model's levels
  const stated = new Set(said.map((s) => { const m = s.match(/^all (\w+) effort levels\b/); need(m, `Unrecognized effort statement: ${short(s)}`); return m[1]; }));
  need(stated.size === 1 && NUMBERS.indexOf([...stated][0]) + 1 === levels.length, `Effort statement does not match the levels table: ${short(said[0])}`);
  // The table lists levels from most to least effort; stored from least to most.
  return (levels as string[]).reverse();
}

// ---- Identity and confirmation -----------------------------------------------

function identity(ctx: DetailContext) {
  const raw = ctx.doc(md(ctx.model.url)), body = visible(raw);
  const front = raw.startsWith("---\n") ? raw.slice(4, Math.max(4, raw.indexOf("\n---\n", 3))) : "";
  const field = (key: string) => front.split("\n").find((l) => l.startsWith(`${key}: `))?.slice(key.length + 2).trim().replace(/^"(.*)"$/, "$1");
  need(field("title") === ctx.model.name, `Model page title is not ${ctx.model.name}`.slice(0, 120));
  need(field("url") === ctx.model.url, "Model page URL does not match the lineup link");
  const ids = body.split("\n").filter((l) => l.startsWith("Model ID: ")).map((l) => code(l.slice(10)));
  need(ids.length === 1 && ids[0] === ctx.model.id, `Model page ID is not ${ctx.model.id}`.slice(0, 120));
  need(code(value(specification(ctx, "Model IDs", "Platform|Model ID"), FIRST_PARTY)) === ctx.model.id, "Model page Claude API ID does not match");
}

/**
 * Statements on the model page outside its Status cell can only hold the model.
 * Throws, quoting it, when a sentence anywhere in the page's prose (callouts,
 * notes, bullets included) states this model's own status or access, or when the
 * banner under the title has an unreviewed label. Shared by confirm, access and
 * availability, so they cannot disagree.
 */
function ownStatements(ctx: DetailContext): void {
  const body = visible(ctx.doc(md(ctx.model.url)));
  const { lines, heads } = outline(body);
  const firstHeading = heads[0]?.line ?? lines.length;
  for (let i = 0; i < firstHeading; i++) {
    const banner = /^\*\*([^*]{1,80})\*\*/.exec(lines[i].trim());
    if (banner) need(BANNER_LABELS.includes(text(banner[1])), `Unrecognized page banner: ${short(text(banner[1]))}`);
  }
  const inTable = new Set(tables(body).flatMap((t) => Array.from({ length: t.lines[1] - t.lines[0] }, (_, k) => t.lines[0] + k)));
  let next = 0, ownSection = true;
  lines.forEach((line, i) => {
    let isHeading = false;
    while (next < heads.length && heads[next].line <= i) { if (heads[next].level <= 2) ownSection = OWN_SECTIONS.includes(heads[next].title); isHeading ||= heads[next].line === i; next++; }
    if (isHeading || inTable.has(i) || !line.trim()) return;
    for (const sentence of text(line.replace(/<[^<>]*>/g, " ")).split(/(?<=[.!?])\s+/)) {
      need(!statesOwnStatus(sentence, ctx.model, ownSection), `Page states its status or access: ${short(sentence)}`);
    }
  });
}

/**
 * What the model's own page states. Its lifecycle comes from its Status cell
 * alone, in a reviewed exact value. "ga" also needs a row for it in the
 * lineup's all-models table without a note (where Anthropic notes limited
 * availability); a note there holds the model. Rows of the Availability table
 * about platforms are about those platforms, not the model.
 */
function confirm(ctx: DetailContext): Confirmation {
  identity(ctx);
  ownStatements(ctx);
  const body = visible(ctx.doc(md(ctx.model.url)));
  let lifecycle: Lifecycle = "unknown";
  if (section(section(body, 2, SPECIFICATIONS) ?? "", 3, "Availability") !== null) {
    const spec = specification(ctx, "Availability");
    const cell = spec.rows.get("Status");
    if (cell !== undefined) {
      const status = text(cell);
      need(hasOwn(STATUS_VALUES, status), `Unreviewed status: ${short(status)}`);
      lifecycle = STATUS_VALUES[status];
    }
    for (const [label, v] of spec.rows) {
      if (AVAILABILITY_ROWS.includes(label)) continue;
      need(!FLAGGED.test(`${label} ${text(v)}`), `Unreviewed availability row: ${short(`${label}: ${text(v)}`)}`);
    }
    for (const line of spec.extra) need(!FLAGGED.test(line), `Unreviewed line in Availability: ${short(line)}`);
  }
  if (lifecycle === "ga") {
    const listed = allModelsRows(visible(ctx.doc(LINEUP)), ctx.model);
    if (!listed?.length) lifecycle = "unknown";
    for (const { note } of listed ?? []) need(!note, `The all-models table notes it: ${short(note)}`);
  }
  let modelClass: ModelClass = "unknown";
  try {
    const [inputs, outputs] = io(ctx).map((side, k) => modalities(side, k ? "output" : "input"));
    modelClass = !outputs.includes("text") ? "other" : inputs.includes("text") ? "chat" : "unknown";
  } catch { /* not stated in a reviewed form: the lineup's statement decides */ }
  return { lifecycle, modelClass };
}

// ---- Adapter ----------------------------------------------------------------

export const claudeAdapter: ProviderAdapter = {
  provider: "claude",
  allowed(raw) {
    try {
      const url = new URL(raw);
      return url.href === raw && !/[?#]/.test(raw) && url.protocol === "https:" && url.hostname === "platform.claude.com" && !url.username && !url.password && !url.port && !url.search && !url.hash && PATHS.test(url.pathname);
    } catch { return false; }
  },
  discoveryDocuments: [LINEUP],
  discover,
  confirmationDocuments: (model) => [md(model.url), LINEUP],
  confirm,
  detailDocuments: (model) => [md(model.url), EFFORT, PDF],
  identity,
  fields: {
    inputs(ctx) {
      const inputs = modalities(io(ctx)[0], "input");
      need(PDF_RULE.test(visible(ctx.doc(PDF))), "PDF support rule not recognized");
      // The rule covers active models only, so PDF input also depends on the model's stated status.
      if (statusOf(specification(ctx, "Availability")) === "active" && !inputs.includes("pdf")) inputs.push("pdf");
      return { value: inputs, sourceUrl: ctx.model.url, alsoFrom: [pageOf(PDF)] };
    },
    outputs: (ctx) => ({ value: modalities(io(ctx)[1], "output"), sourceUrl: ctx.model.url }),
    context(ctx) {
      const tokensNow = tokens(value(specification(ctx, "Capabilities"), "Context window"), "context window");
      const shown = summary(ctx).get("Context window");
      if (shown !== undefined) need(tokens(shown, "context window") === tokensNow, "Summary and specification context windows differ");
      return { value: { tokens: tokensNow, kind: "context" }, sourceUrl: ctx.model.url };
    },
    output(ctx) {
      // Only the synchronous limit; the Batch API beta limit is a separate row and not this value.
      const max = tokens(value(specification(ctx, "Capabilities"), "Max output"), "max output");
      const shown = summary(ctx).get("Max output");
      if (shown !== undefined) need(tokens(shown, "max output") === max, "Summary and specification max outputs differ");
      return { value: { tokens: max }, sourceUrl: ctx.model.url };
    },
    reasoning(ctx) {
      const spec = specification(ctx, "Capabilities");
      const mode = spec.rows.has("Thinking") ? text(value(spec, "Thinking")) : null;
      const effort = spec.rows.get("Default effort");
      const fallback = effort === undefined ? null : code(effort);
      need(effort === undefined || fallback, `Unrecognized default effort: ${short(effort ?? "")}`);
      return { value: { levels: effortLevels(ctx), mode, default: fallback ?? null }, sourceUrl: ctx.model.url, alsoFrom: [pageOf(EFFORT)] };
    },
    pricing: (ctx) => ({ value: pricing(ctx), sourceUrl: ctx.model.url }),
    access(ctx) {
      // A restriction stated on the page would make the platform list misleading.
      ownStatements(ctx);
      const platforms = text(value(specification(ctx, "Availability"), "Platforms"));
      need(platforms.length <= 300, `Unrecognized platform list: ${short(platforms)}`);
      return { value: platforms, sourceUrl: ctx.model.url };
    },
    availability: (ctx) => ({ value: availability(ctx), sourceUrl: ctx.model.url }),
  },
};
