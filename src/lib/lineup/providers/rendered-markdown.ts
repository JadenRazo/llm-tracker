// Google has served the same docs in two Markdown forms. The tagged form is
// Markdoc source: "{% table %}", "{% card %}", "{% callout %}". Since December
// 2026 the pages arrive rendered: HTML tables, quoted notes, cards as
// paragraphs, pricing tiers as a title line above a table.
//
// This module rewrites the rendered form as the tagged one, so that the reading
// rules exist once. It only restores structure, and only structure it knows:
// what it does not recognise stays text or becomes a block no rule accepts, so
// the rule that needs it fails its own field or holds the entry. No value is
// decided here. Documents are untrusted and up to 2 MiB: every pass is linear.

const MODEL_PATH = "/docs/models/";
/** Headers of the tables that the tagged form marks variant="model". */
const MODEL_TABLES = ["Property|Description", "Model|Endpoint"];
/** The callout types of the tagged form. A quote under any other label, or none, becomes a "quote" callout, which no rule reads as a note. */
const CALLOUTS = ["note", "caution", "warning", "info"];
/** The pricing tiers. A title line above a table is a tier only under one of these names; any other table stays outside the tiers, where the price rules reject it. */
const TIERS = ["Standard", "Batch", "Flex", "Priority", "Contributor"];
const MAX_LINE = 4000;
/** Longest note between a tier's title and its table, in lines. */
const MAX_NOTE = 60;
/** Longest card title, in characters. A longer paragraph above a spec list is not its title. */
const MAX_TITLE = 120;

/** Removes every "open ... close" span; an unclosed span runs to the end. */
export function cut(body: string, open: string, close: string): string {
  let out = "", at = 0;
  for (;;) {
    const start = body.indexOf(open, at);
    if (start < 0) return out + body.slice(at);
    out += body.slice(at, start);
    const end = body.indexOf(close, start + open.length);
    if (end < 0) return out;
    at = end + close.length;
  }
}

/** Drops fenced code (prompts and samples). */
export function dropFences(body: string): string {
  return body.includes("```") || body.includes("~~~") ? withoutFences(body.split("\n")).join("\n") : body;
}
const fenceOf = (line: string) => (line.includes("```") || line.includes("~~~") ? line.match(/^[ \t]{0,40}(`{3}|~{3})/)?.[1] : undefined);
function withoutFences(lines: string[]): string[] {
  const out: string[] = [];
  let fence: string | null = null;
  for (const line of lines) {
    const marker = fenceOf(line);
    if (marker && (fence === null || marker === fence)) { fence = fence === null ? marker : null; continue; }
    if (fence === null) out.push(line);
  }
  return out;
}
/** Whether a tag stands anywhere but in fenced code, quoted or not: a code sample that shows a tag does not make the page a tagged one. */
function hasTags(lines: string[]): boolean {
  let fence: string | null = null, quoted: string | null = null;
  for (const line of lines) {
    if (line.startsWith(">")) {
      const marker = fenceOf(line.replace(/^> ?/, ""));
      if (marker && (quoted === null || marker === quoted)) { quoted = quoted === null ? marker : null; continue; }
      if (quoted === null && fence === null && line.includes("{%")) return true;
      continue;
    }
    quoted = null; // a fence opened inside a quote ends with the quote
    const marker = fenceOf(line);
    if (marker && (fence === null || marker === fence)) { fence = fence === null ? marker : null; continue; }
    if (fence === null && line.includes("{%")) return true;
  }
  return false;
}

/**
 * The tagged form of a document without its fenced code. A document that
 * already has tags is not rewritten. `cards` is for the lineup page: its model
 * cards are restored as well.
 */
export function taggedForm(body: string, cards = false): string {
  let lines: string[] | null = null;
  if (body.includes("{%")) {
    lines = body.split("\n");
    if (hasTags(lines)) return dropFences(body);
  }
  // One pass over the lines for each kind of block, and only for the kinds the document has.
  lines ??= body.split("\n");
  if (body.startsWith(">") || body.includes("\n>")) lines = tagCallouts(lines);
  if (body.includes("```") || body.includes("~~~")) lines = withoutFences(lines);
  const tagged = tagBlocks(lines).join("\n");
  return cards ? tagCards(tagged) : tagged;
}

/**
 * Every quote becomes a callout. "> **Note:**" and "> Note: text" are the two
 * renderings of a note (the second when the text itself begins with the
 * label), likewise for the other types; the text keeps a label it began with.
 */
function tagCallouts(lines: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].startsWith(">")) { out.push(lines[i]); continue; }
    const inner: string[] = [];
    for (; i < lines.length && lines[i].startsWith(">"); i++) inner.push(lines[i].replace(/^> ?/, ""));
    i--;
    const head = inner[0].slice(0, 40), bold = head.match(/^\*\*([A-Z][A-Za-z ]{2,30}):\*\*/), bare = bold ? null : head.match(/^([A-Z][a-z]{2,20}): /);
    const word = (bold ?? bare)?.[1].toLowerCase() ?? "", type = CALLOUTS.includes(word) ? word : "quote";
    if (bold) inner[0] = inner[0].slice(bold[0].length); // the label is the type; an unknown one is dropped with it
    out.push(`{% callout type="${type}" %}`);
    // A fence opened inside a quote ends with the quote.
    for (const line of withoutFences(inner)) out.push("  " + line);
    out.push("{% /callout %}");
  }
  return out;
}

/** A heading's text and anchor: "Title {#id .class}". */
export function anchored(text: string): { title: string; id: string } | null {
  const at = text.lastIndexOf("{#");
  const id = at > 0 && text.length < MAX_LINE ? text.slice(at).match(/^\{#([A-Za-z0-9_.-]{1,120})(?: \.[A-Za-z0-9_-]{1,60}){0,5}\}\s*$/) : null;
  return id && { title: text.slice(0, at).trimEnd(), id: id[1] };
}
/** "## Title {#id}" as "## Title  {% id="id" %}". */
function tagHeading(line: string): string {
  const heading = anchored(line);
  return heading ? `${heading.title}  {% id="${heading.id}" %}` : line;
}

/** A line that starts or ends an HTML table, in any spelling: only the plain one is translated. */
const opensTable = (line: string) => line.length < MAX_LINE && line.includes("<t") && /^[ \t]{0,40}<table\b/.test(line);
const closesTable = (line: string) => line.length < MAX_LINE && line.includes("</t") && /^[ \t]{0,40}<\/table\b/.test(line);
const footnote = (line: string | undefined) => line !== undefined && line.startsWith("* ") && !line.startsWith("*  "); // a list item has three spaces

interface Table { tagged: string[]; end: number; marks: number }
/** Headings, tables, and the title lines that stand for pricing tiers. */
function tagBlocks(lines: string[]): string[] {
  const out: string[] = [];
  // The first </table> at or after line `from`, kept so that a run of opening tags is not searched once each.
  let from = 0, close = -1;
  const table = (start: number): Table | null => {
    if (lines[start] !== "<table>") return null;
    if (start < from || start > close) { from = start; close = lines.indexOf("</table>", start); if (close < 0) close = lines.length; }
    if (close === lines.length) return null;
    const read = tagTable(lines, start + 1, close);
    return read && { ...read, end: close };
  };
  const skipBlank = (at: number) => { while (at < lines.length && !lines[at].trim()) at++; return at; };
  /** A tier: its title, a blank line, at most one note, and a table. */
  const tier = (i: number): (Table & { note: string[] }) | null => {
    const first = lines[i]?.charCodeAt(0);
    if (!(first >= 65 && first <= 90) || !TIERS.includes(lines[i]) || (i > 0 && lines[i - 1].trim()) || lines[i + 1]?.trim()) return null;
    let at = skipBlank(i + 1);
    const note: string[] = [];
    if (lines[at]?.startsWith("{% callout ")) {
      const end = lines.indexOf("{% /callout %}", at);
      if (end < 0 || end - at > MAX_NOTE) return null;
      note.push(...lines.slice(at, end + 1), "");
      at = skipBlank(end + 1);
    }
    const found = table(at);
    return found && { ...found, note };
  };
  let inTiers = false;
  for (let i = 0; i < lines.length; i++) {
    const found = tier(i);
    if (found) {
      if (!inTiers) out.push("{% tabs %}");
      out.push(`{% tab title="${lines[i]}" %}`, ...found.note, ...found.tagged);
      i = found.end;
      // "* text" under the table is a footnote, written as the tagged form writes it. The tier keeps
      // one for each "*" its table carries. Any more follow the tiers, where no footnote is accepted.
      const after: string[] = [];
      let kept = 0;
      for (let next = skipBlank(i + 1); footnote(lines[next]); next = skipBlank(i + 1)) {
        const to = kept++ < found.marks ? out : after;
        to.push("", "{% sup %}*{% /sup %} " + lines[next].slice(2));
        for (i = next + 1; i < lines.length && lines[i].trim(); i++) to.push(lines[i]);
        i--;
      }
      out.push("{% /tab %}");
      inTiers = !after.length && tier(skipBlank(i + 1)) !== null;
      if (!inTiers) out.push("{% /tabs %}", ...after);
      continue;
    }
    if (inTiers) { if (lines[i].trim()) { out.push("{% /tabs %}"); inTiers = false; } else { out.push(lines[i]); continue; } }
    if (opensTable(lines[i])) {
      const plain = table(i);
      if (plain) { out.push(...plain.tagged); i = plain.end; continue; }
      // Not the plain layout: it stays text to its end, and so does any table inside it.
      // One that never ends leaves the rest of the document as text.
      for (let depth = 0; i < lines.length; i++) {
        out.push(lines[i]);
        if (opensTable(lines[i])) depth++;
        else if (closesTable(lines[i]) && --depth === 0) break;
      }
      continue;
    }
    out.push(lines[i].startsWith("#") ? tagHeading(lines[i]) : lines[i]);
  }
  if (inTiers) out.push("{% /tabs %}");
  return out;
}

/** The lines from `start` up to </table>; null for any layout but one tag per line and rows of equal length. `marks` counts the cells that end in a footnote "*". */
function tagTable(lines: string[], start: number, end: number): { tagged: string[]; marks: number } | null {
  const rows: string[][][] = [];
  let row: string[][] | null = null, cell: string[] | null = null, closer = "";
  for (let at = start; at < end; at++) {
    const line = lines[at];
    if (cell) {
      if (line === closer) { row!.push(cell); cell = null; }
      else if ((line.includes("<") && /^\s*<\/?(?:table|thead|tbody|tfoot|tr|td|th)\b/i.test(line)) || line.trim() === "---") return null;
      else cell.push(line);
    } else if (line === "<td>" || line === "<th>") { if (!row) return null; cell = []; closer = "</" + line.slice(1); }
    else if (line === "<td></td>" || line === "<th></th>") { if (!row) return null; row.push([]); }
    else if (line === "<tr>") { if (row) return null; row = []; }
    else if (line === "</tr>") { if (!row?.length) return null; rows.push(row); row = null; }
    else if (line.trim() && !/^<\/?(?:thead|tbody)>$/.test(line)) return null;
  }
  if (row || cell || !rows.length || rows.some((cells) => cells.length !== rows[0].length)) return null;
  const header = rows[0].map((cellLines) => cellLines.join(" ").trim()).join("|");
  const tagged = [MODEL_TABLES.includes(header) ? '{% table variant="model" %}' : "{% table %}"];
  let marks = 0;
  rows.forEach((cells, i) => {
    if (i) tagged.push("", "  ---", "");
    for (const cellLines of cells) {
      const before = tagged.length;
      tagCell(cellLines, tagged);
      if (tagged.length === before) tagged.push("  * ");
      else if (/[^*]\*$/.test(tagged[tagged.length - 1].trimEnd().slice(-2))) marks++;
    }
  });
  tagged.push("{% /table %}");
  return { tagged, marks };
}

/**
 * One cell, added to `out`: each "**Label**" joined with its value, each named capability followed
 * by its badge. Lines after the first are indented, so that none of them reads as a new cell.
 */
function tagCell(lines: string[], out: string[]): void {
  let from = 0, to = lines.length;
  while (from < to && !lines[from].trim()) from++;
  while (to > from && !lines[to - 1].trim()) to--;
  let capability = false, first = true;
  for (let i = from; i < to; i++) {
    let line = first ? lines[i].trimStart() : lines[i];
    if (line.length < MAX_LINE && line.trim()) {
      if (line.startsWith("**") && /^\*\*[^*]{1,120}\*\*(?:\s|$)/.test(line)) {
        // The whole value up to the next blank line, wherever it wraps: a value is never cut short.
        line = line.trimEnd();
        while (i + 1 < to && lines[i + 1].trim()) line += " " + lines[++i].trim();
      } else if (capability) line = badge(line.trim()) ?? line;
      if (line.includes("[[*]](")) line = line.replace(/\[\[\*\]\]\([^)\s]{1,300}\)/g, (mark) => `{% sup %}${mark}{% /sup %}`);
      capability = line.startsWith("[**") && /^\[\*\*[^*\]]{1,120}\*\*\]\([^)\s]{1,300}\)$/.test(line);
    }
    out.push((first ? "  * " : "    ") + line);
    first = false;
  }
}
function badge(text: string): string | null {
  if (text === "supported" || text === "not-supported") return `{% badge type="${text}" /%}`;
  return /^Supported \([^()"%]{1,200}\)$/.test(text) ? `{% badge label=${text} type="supported" /%}` : null;
}

const attribute = (name: string, value: string) => `${name}="${value.replace(/\s+/g, " ").trim().replaceAll('"', "”").replaceAll("%}", "% }")}" `;
/** A card's closing line: nothing but links. */
const LINKS = /^(?:\[[^\]]{0,200}\]\([^)\s]{0,500}\)\s{0,8}){1,8}$/;
const SPEC = /^\*[ \t]+\*[^*]{1,80}\*[ \t]+\*\*[^*]{1,200}\*\*\s*$/;

/**
 * The lineup page's cards, in a translated document. Each starts its paragraph
 * at the first column, which nothing inside a translated table or callout does:
 *   [Title](/docs/models/slug) — Badge — description
 * or a "Title — description" paragraph, a list of "*Label* **value**" lines
 * and a line of links. A link followed by one phrase is a sentence, not a card.
 * A spec list without such a title paragraph is still a card, without a title,
 * so that the entry is held and not lost.
 */
function tagCards(body: string): string {
  const parts = body.split(/\n[ \t]*\n/), out: string[] = [];
  let title: string | null = null; // the paragraph before, when it can be a card's title
  let raw = 0; // inside a table that was left as text
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i].charCodeAt(0) === 10 ? parts[i].replace(/^\n+/, "") : parts[i];
    if (raw > 0 || part.includes("<table")) {
      for (const line of part.split("\n")) { if (opensTable(line)) raw++; else if (closesTable(line) && raw > 0) raw--; }
      title = null;
      out.push(part);
      continue;
    }
    if (part.startsWith("*") && SPEC.test(part.slice(0, MAX_LINE).split("\n", 1)[0])) {
      const [name, ...rest] = (title ?? "").replace(/\s+/g, " ").split(" — ");
      const titled = title !== null && rest.length > 0 && name.length > 0 && name.length <= MAX_TITLE;
      if (titled) out.pop();
      const links = (parts[i + 1] ?? "").trim();
      const hrefs = links.length < MAX_LINE && LINKS.test(links) ? [...links.matchAll(/\]\(([^)\s]{0,500})\)/g)].map((m) => m[1]) : [];
      if (hrefs.length) i++;
      const about = titled ? (rest.length > 1 && rest[0].length <= 40 ? attribute("badge", rest[0]) + attribute("description", rest.slice(1).join(" — ")) : attribute("description", rest.join(" — "))) : "";
      out.push([`{% card ${about}${attribute("title", titled ? name : "")}variant="model-card" %}`, part.trimEnd(), "", ...hrefs.map((href) => `{% button ${attribute("href", href)}/%}`), "{% /card %}"].join("\n"));
      title = null;
      continue;
    }
    const linked = part.startsWith("[") && part.length < MAX_LINE ? part.trim().replace(/\s+/g, " ").match(/^\[([^\]]{1,200})\]\(([^)\s]{1,300})\) — ([^—]{1,40}) — (.{1,4000})$/) : null;
    if (linked?.[2].includes(MODEL_PATH)) {
      out.push(`{% card ${attribute("badge", linked[3])}${attribute("description", linked[4])}${attribute("href", linked[2])}${attribute("title", linked[1])}variant="model" /%}`);
      title = null;
      continue;
    }
    title = part.length < MAX_LINE && /^[^\s#>{<[*|]/.test(part) ? part.trim() : null;
    out.push(part);
  }
  return out.join("\n\n");
}
