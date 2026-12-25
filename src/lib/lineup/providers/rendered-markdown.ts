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
/** Where the text of a quote line begins (after up to three spaces, ">" and one space), or -1 for any other line. */
function quoteStart(line: string): number {
  let at = 0;
  while (at < 3 && line.charCodeAt(at) === 32) at++;
  if (line.charCodeAt(at) !== 62) return -1;
  return line.charCodeAt(at + 1) === 32 ? at + 2 : at + 1;
}
const append = (to: string[], lines: string[]) => { for (const line of lines) to.push(line); };
/** Whether a tag stands anywhere but in fenced code, quoted or not: a code sample that shows a tag does not make the page a tagged one. */
function hasTags(lines: string[]): boolean {
  let fence: string | null = null, quoted: string | null = null;
  for (const line of lines) {
    const text = quoteStart(line);
    if (text >= 0) {
      const marker = fenceOf(line.slice(text));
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
  if (body.includes(">")) lines = tagCallouts(lines);
  if (body.includes("```") || body.includes("~~~")) lines = withoutFences(lines);
  const tagged = tagBlocks(lines, cards).join("\n");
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
    let text = quoteStart(lines[i]);
    if (text < 0) { out.push(lines[i]); continue; }
    const inner: string[] = [];
    for (; text >= 0; text = ++i < lines.length ? quoteStart(lines[i]) : -1) inner.push(lines[i].slice(text));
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
const SPEC = /^\*[ \t]+\*[^*]{1,80}\*[ \t]+(?:\*\*[^*]{1,200}\*\*|`[^`*]{1,200}`)\s*$/;
/** A card's model code written as code (first seen 2026-12-24). The tagged form, which the adapter reads, has it in bold. */
const CODE_SPEC = /^(\*[ \t]+\*[^*\n]{1,80}\*[ \t]+)`([^`*\n]{1,200})`(?=[ \t]*$)/gm;
/**
 * A footnote line: up to three spaces, a run of stars, white space, then its text, whatever
 * the text opens with ("* text", "** **Bold:** text"). Returns where the text starts, or 0
 * for any other line. Not a list item (one star and three spaces, as the docs write lists),
 * not emphasis ("*text*", "**Bold:** text", closed on its line or a later one of its
 * paragraph), and on the lineup page not a card's "* *Label* **value**" line.
 */
function footnoteText(lines: string[], i: number, cards: boolean): number {
  const line = lines[i];
  if (line === undefined) return 0;
  let at = 0;
  while (at < 3 && line.charCodeAt(at) === 32) at++;
  if (line.charCodeAt(at) !== 42) return 0;
  const first = at;
  while (line.charCodeAt(at) === 42) at++;
  const stars = at - first, gap = at;
  while (line.charCodeAt(at) === 32 || line.charCodeAt(at) === 9) at++;
  if (at >= line.length || (stars === 1 && at - gap >= 3)) return 0;
  if (at === gap) {
    // Without a space it is a footnote only if no later star of the paragraph closes the run, as emphasis is closed.
    // Each look ahead ends at the next line with a star, so all of them together read every line once.
    if (line.indexOf("*", at) >= 0) return 0;
    for (let next = i + 1; next < lines.length && lines[next].trim(); next++) if (lines[next].includes("*")) return 0;
    return at;
  }
  if (cards && stars === 1 && line.charCodeAt(at) === 42 && line.length < MAX_LINE && SPEC.test(line.slice(first))) return 0;
  return at;
}
/** The number of stars a footnote line opens with. */
function footnoteStars(line: string): number {
  let at = 0;
  while (line.charCodeAt(at) === 32) at++;
  const first = at;
  while (line.charCodeAt(at) === 42) at++;
  return at - first;
}
/** A footnote line as the tagged form writes it, so that it is never read as a sentence of the page. */
const SUP = ["", "{% sup %}*{% /sup %} ", "{% sup %}**{% /sup %} ", "{% sup %}***{% /sup %} ", "{% sup %}****{% /sup %} "];
function tagFootnote(line: string, text: number): string {
  const stars = footnoteStars(line);
  return (stars < SUP.length ? SUP[stars] : `{% sup %}${"*".repeat(stars)}{% /sup %} `) + line.slice(text);
}
/** The footnote mark a cell ends in ("Price*", "Price**"), as its number of stars; 0 for none, and for emphasis ("*text*"). */
function markOf(cell: string[]): number {
  let at = cell.length - 1;
  while (at >= 0 && !cell[at].trim()) at--;
  if (at < 0) return 0;
  const line = cell[at].trimEnd();
  let stars = 0;
  while (stars < 5 && line.charCodeAt(line.length - 1 - stars) === 42) stars++;
  return stars >= 1 && stars <= 4 && line.indexOf("*") === line.length - stars ? stars : 0;
}

interface Table { tagged: string[]; end: number; marks: Set<number> }
/** Headings, tables, and the title lines that stand for pricing tiers. */
function tagBlocks(lines: string[], cards: boolean): string[] {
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
  let inTiers = false, inCallout = false;
  for (let i = 0; i < lines.length; i++) {
    const found = tier(i);
    if (found) {
      if (!inTiers) out.push("{% tabs %}");
      out.push(`{% tab title="${lines[i]}" %}`);
      append(out, found.note);
      append(out, found.tagged);
      i = found.end;
      // The footnotes under the table. The tier keeps the first one for each mark its table carries
      // ("*", "**"). Any other ends the tiers and stands outside them, where no footnote is accepted:
      // the page no longer says where the last tier ends, so a footnote the table does not call for
      // is not the tier's.
      const kept = new Set<number>();
      let next = skipBlank(i + 1), note = footnoteText(lines, next, cards);
      for (; note; next = skipBlank(i + 1), note = footnoteText(lines, next, cards)) {
        const stars = footnoteStars(lines[next]);
        if (!found.marks.has(stars) || kept.has(stars)) break;
        kept.add(stars);
        out.push("", tagFootnote(lines[next], note));
        for (i = next + 1; i < lines.length && lines[i].trim(); i++) out.push(lines[i]);
        i--;
      }
      out.push("{% /tab %}");
      inTiers = !note && tier(next) !== null;
      if (!inTiers) out.push("{% /tabs %}");
      continue;
    }
    if (inTiers) { if (lines[i].trim()) { out.push("{% /tabs %}"); inTiers = false; } else { out.push(lines[i]); continue; } }
    if (opensTable(lines[i])) {
      const plain = table(i);
      if (plain) { append(out, plain.tagged); i = plain.end; continue; }
      // Not the plain layout: it stays text to its end, and so does any table inside it.
      // One that never ends leaves the rest of the document as text.
      for (let depth = 0; i < lines.length; i++) {
        out.push(lines[i]);
        if (opensTable(lines[i])) depth++;
        else if (closesTable(lines[i]) && --depth === 0) break;
      }
      continue;
    }
    // A footnote is tagged wherever it stands, except in a callout, whose own rules read all of its text.
    const line = lines[i];
    if (line.charCodeAt(0) === 123) { if (line.startsWith("{% callout ")) inCallout = true; else if (line === "{% /callout %}") inCallout = false; }
    const note = inCallout ? 0 : footnoteText(lines, i, cards);
    out.push(note ? tagFootnote(line, note) : line.startsWith("#") ? tagHeading(line) : line);
  }
  if (inTiers) out.push("{% /tabs %}");
  return out;
}

/** The lines from `start` up to </table>; null for any layout but one tag per line and rows of equal length. `marks` holds the footnote marks its cells end in. */
function tagTable(lines: string[], start: number, end: number): { tagged: string[]; marks: Set<number> } | null {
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
  const marks = new Set<number>();
  rows.forEach((cells, i) => {
    if (i) tagged.push("", "  ---", "");
    for (const cellLines of cells) {
      const before = tagged.length;
      tagCell(cellLines, tagged);
      if (tagged.length === before) tagged.push("  * ");
      const mark = markOf(cellLines);
      if (mark) marks.add(mark);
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

/**
 * The lineup page's cards, in a translated document. Each starts its paragraph
 * at the first column, which nothing inside a translated table or callout does:
 *   [Title](/docs/models/slug) — Badge — description
 * or a "Title — description" paragraph, a list of "*Label* **value**" (or "*Label* `value`") lines
 * and a line of links. A badge is one word. A link followed by anything else may be a
 * card without a badge or a sentence. Under a "## " heading, where the cards are, it is a card
 * with an empty badge, which no rule accepts: the entry is held, and it names
 * nothing. In the page's introduction it stays the sentence it reads as. A spec
 * list without a title paragraph is likewise a card without a title: held, not lost.
 */
function tagCards(body: string): string {
  const parts = body.split(/\n[ \t]*\n/), out: string[] = [];
  let before: string | null = null; // the paragraph before, which may be a card's title
  let raw = 0; // inside a table that was left as text
  let sectioned = false; // under a "## " heading, not under a "# " one
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i].charCodeAt(0) === 10 ? parts[i].replace(/^\n+/, "") : parts[i];
    if (part.charCodeAt(0) === 35 || part.includes("\n#")) {
      const second = part.startsWith("## ") ? 0 : part.lastIndexOf("\n## "), top = part.startsWith("# ") ? 0 : part.lastIndexOf("\n# ");
      if (second >= 0 || top >= 0) sectioned = second > top;
    }
    if (raw > 0 || part.includes("<table")) {
      for (const line of part.split("\n")) { if (opensTable(line)) raw++; else if (closesTable(line) && raw > 0) raw--; }
      before = null;
      out.push(part);
      continue;
    }
    if (part.startsWith("*") && SPEC.test(part.slice(0, MAX_LINE).split("\n", 1)[0])) {
      const title = before !== null && before.length < MAX_LINE && /^[^\s#>{<[*|]/.test(before) ? before.trim() : null;
      const [name, ...rest] = (title ?? "").replace(/\s+/g, " ").split(" — ");
      const titled = title !== null && rest.length > 0 && name.length > 0 && name.length <= MAX_TITLE;
      if (titled) out.pop();
      const links = (parts[i + 1] ?? "").trim();
      const hrefs = links.length < MAX_LINE && LINKS.test(links) ? [...links.matchAll(/\]\(([^)\s]{0,500})\)/g)].map((m) => m[1]) : [];
      if (hrefs.length) i++;
      const about = titled ? (rest.length > 1 && rest[0].length <= 40 ? attribute("badge", rest[0]) + attribute("description", rest.slice(1).join(" — ")) : attribute("description", rest.join(" — "))) : "";
      out.push([`{% card ${about}${attribute("title", titled ? name : "")}variant="model-card" %}`, part.trimEnd().replace(CODE_SPEC, "$1**$2**"), "", ...hrefs.map((href) => `{% button ${attribute("href", href)}/%}`), "{% /card %}"].join("\n"));
      before = null;
      continue;
    }
    const linked = part.startsWith("[") && part.length < MAX_LINE ? part.trim().replace(/\s+/g, " ").match(/^\[([^\]]{1,200})\]\(([^)\s]{1,300})\) — (.{1,4000})$/) : null;
    const about = linked?.[2].includes(MODEL_PATH) ? linked[3].split(" — ") : null, badged = about !== null && about.length > 1 && /^\S{1,40}$/.test(about[0]);
    if (linked && about && (badged || sectioned)) {
      out.push(`{% card ${attribute("badge", badged ? about[0] : "")}${attribute("description", badged ? about.slice(1).join(" — ") : linked[3])}${attribute("href", linked[2])}${attribute("title", linked[1])}variant="model" /%}`);
      before = null;
      continue;
    }
    before = part;
    out.push(part);
  }
  return out.join("\n\n");
}
