// Google has served the same docs in two Markdown forms. The tagged form is
// Markdoc source: "{% table %}", "{% card %}", "{% callout %}". Since December
// 2026 the pages arrive rendered: HTML tables, "> **Note:**" quotes, cards as
// paragraphs, pricing tabs as a title line above a table.
//
// This module rewrites the rendered form as the tagged one, so that the reading
// rules exist once. It only restores structure. Anything it does not recognise
// stays as plain text: the rule that needs it then finds nothing and fails its
// own field or holds the entry, and no value is guessed. Documents are untrusted
// and up to 2 MiB, so every pass is linear.

const MODEL_PATH = "/docs/models/";
/** Headers of the tables that the tagged form marks variant="model". */
const MODEL_TABLES = ["Property|Description", "Model|Endpoint"];
const MAX_LINE = 4000;
/** Longest note between a tab's title and its table, in lines. */
const MAX_NOTE = 60;

/** Drops fenced code (prompts and samples). */
export function dropFences(body: string): string {
  return body.includes("```") || body.includes("~~~") ? withoutFences(body.split("\n")).join("\n") : body;
}
function withoutFences(lines: string[]): string[] {
  const out: string[] = [];
  let fence: string | null = null;
  for (const line of lines) {
    const marker = line.includes("```") || line.includes("~~~") ? line.match(/^[ \t]{0,40}(`{3}|~{3})/)?.[1] : undefined;
    if (marker && (fence === null || marker === fence)) { fence = fence === null ? marker : null; continue; }
    if (fence === null) out.push(line);
  }
  return out;
}

/**
 * The tagged form of a document without its fenced code. A document that
 * already has tags is not rewritten. `cards` is for the lineup page: its model
 * cards are restored as well.
 */
export function taggedForm(body: string, cards = false): string {
  if (body.includes("{%")) return dropFences(body);
  // One pass over the lines for each kind of block, and only for the kinds the document has.
  let lines = body.split("\n");
  if (body.includes("> **")) lines = tagCallouts(lines);
  if (body.includes("```") || body.includes("~~~")) lines = withoutFences(lines);
  const tagged = tagBlocks(lines).join("\n");
  return cards ? tagCards(tagged) : tagged;
}

/** "> **Note:** text" quotes. A quote without such a label is left as it is. */
function tagCallouts(lines: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const label = lines[i].startsWith("> **") ? lines[i].slice(0, MAX_LINE).match(/^> \*\*([A-Z][a-z]{2,20}):\*\*/) : null;
    if (!label) { out.push(lines[i]); continue; }
    const inner = [lines[i].slice(label[0].length)];
    while (i + 1 < lines.length && lines[i + 1].startsWith(">")) inner.push(lines[++i].replace(/^> ?/, ""));
    // A fence opened inside a quote ends with the quote.
    out.push(`{% callout type="${label[1].toLowerCase()}" %}`);
    for (const line of withoutFences(inner)) out.push("  " + line);
    out.push("{% /callout %}");
  }
  return out;
}

/** "## Title {#id .class}" as "## Title  {% id="id" %}". */
function tagHeading(line: string): string {
  const at = line.lastIndexOf("{#");
  const id = at > 0 && line.length < MAX_LINE ? line.slice(at).match(/^\{#([A-Za-z0-9_.-]{1,120})(?: \.[A-Za-z0-9_-]{1,60}){0,5}\}\s*$/) : null;
  return id ? `${line.slice(0, at).trimEnd()}  {% id="${id[1]}" %}` : line;
}

/** A line that starts or ends an HTML table, in any spelling: only the plain one is translated. */
const opensTable = (line: string) => line.length < MAX_LINE && line.includes("<t") && /^[ \t]{0,40}<table\b/.test(line);
const closesTable = (line: string) => line.length < MAX_LINE && line.includes("</t") && /^[ \t]{0,40}<\/table\b/.test(line);
const isTitle = (line: string | undefined) => line !== undefined && /^[A-Z][A-Za-z ]{0,30}$/.test(line);

/** Headings, tables, and the title lines that stand for pricing tabs. */
function tagBlocks(lines: string[]): string[] {
  const out: string[] = [];
  // The first </table> at or after line `from`, kept so that a run of opening tags is not searched once each.
  let from = 0, close = -1;
  const table = (start: number): { tagged: string[]; end: number } | null => {
    if (lines[start] !== "<table>") return null;
    if (start < from || start > close) { from = start; close = lines.indexOf("</table>", start); if (close < 0) close = lines.length; }
    if (close === lines.length) return null;
    const tagged = tagTable(lines, start + 1, close);
    return tagged && { tagged, end: close };
  };
  const skipBlank = (from: number) => { while (from < lines.length && !lines[from].trim()) from++; return from; };
  /** A tab: a title line, a blank line, at most one note, and a table. */
  const tab = (i: number): { note: string[]; tagged: string[]; end: number } | null => {
    const first = lines[i]?.charCodeAt(0);
    if (!(first >= 65 && first <= 90) || !isTitle(lines[i]) || (i > 0 && lines[i - 1].trim()) || lines[i + 1]?.trim()) return null;
    let at = skipBlank(i + 1);
    const note: string[] = [];
    if (lines[at]?.startsWith("{% callout ")) {
      const end = lines.indexOf("{% /callout %}", at);
      if (end < 0 || end - at > MAX_NOTE) return null;
      note.push(...lines.slice(at, end + 1), "");
      at = skipBlank(end + 1);
    }
    const found = table(at);
    return found && { note, ...found };
  };
  let inTabs = false;
  for (let i = 0; i < lines.length; i++) {
    {
      const found = tab(i);
      if (found) {
        if (!inTabs) out.push("{% tabs %}");
        out.push(`{% tab title="${lines[i]}" %}`, ...found.note, ...found.tagged);
        i = found.end;
        // "* text" under the table is its footnote (a list item has three spaces). Any other
        // text ends the tabs, so that the rules for text outside the tiers apply to it.
        for (let next = skipBlank(i + 1); lines[next]?.startsWith("* "); next = skipBlank(i + 1)) {
          if (lines[next].startsWith("*  ")) break;
          out.push("");
          for (i = next; i < lines.length && lines[i].trim(); i++) out.push(lines[i]);
          i--;
        }
        out.push("{% /tab %}");
        inTabs = tab(skipBlank(i + 1)) !== null;
        if (!inTabs) out.push("{% /tabs %}");
        continue;
      }
    }
    if (inTabs) { if (lines[i].trim()) { out.push("{% /tabs %}"); inTabs = false; } else { out.push(lines[i]); continue; } }
    if (opensTable(lines[i])) {
      const found = table(i);
      if (found) { out.push(...found.tagged); i = found.end; continue; }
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
  if (inTabs) out.push("{% /tabs %}");
  return out;
}

/** The lines from `start` up to </table>; null for any layout but one tag per line and rows of equal length. */
function tagTable(lines: string[], start: number, end: number): string[] | null {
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
  const header = rows[0].map((lines) => lines.join(" ").trim()).join("|");
  const out = [MODEL_TABLES.includes(header) ? '{% table variant="model" %}' : "{% table %}"];
  rows.forEach((cells, i) => {
    if (i) out.push("", "  ---", "");
    for (const lines of cells) { const before = out.length; tagCell(lines, out); if (out.length === before) out.push("  * "); }
  });
  out.push("{% /table %}");
  return out;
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
      if (line.startsWith("**") && /^\*\*[^*]{1,120}\*\*\s*$/.test(line)) {
        // The whole value up to the next blank line: a wrapped value is never cut short.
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
/** "Badge — description", or either alone: a single word is a badge. */
function described(parts: string[]): string {
  const badge = parts.length > 1 ? parts[0].length <= 40 : /^\S{1,40}$/.test(parts[0] ?? "");
  const description = (badge ? parts.slice(1) : parts).join(" — ");
  return (badge ? attribute("badge", parts[0]) : "") + (description ? attribute("description", description) : "");
}
/** A card's closing line: nothing but links. */
const LINKS = /^(?:\[[^\]]{0,200}\]\([^)\s]{0,500}\)\s{0,8}){1,8}$/;
/** Longest card title, in characters. A longer paragraph above a spec list is not its title. */
const MAX_TITLE = 120;
const SPEC = /^\*[ \t]+\*[^*]{1,80}\*[ \t]+\*\*[^*]{1,200}\*\*\s*$/;

/**
 * The lineup page's cards, in a translated document:
 *   [Title](/docs/models/slug) — Badge — description
 * or a "Title — description" paragraph, a list of "*Label* **value**" lines and
 * a line of links. A list without a readable title is still a card, so that it
 * is held and not lost.
 */
function tagCards(body: string): string {
  const parts = body.split(/\n[ \t]*\n/), out: string[] = [];
  let title: string | null = null; // the last part, when it can be a card's title paragraph
  for (let i = 0; i < parts.length; i++) {
    const text = parts[i].trim();
    if (text.startsWith("*") && SPEC.test(text.slice(0, MAX_LINE).split("\n", 1)[0])) {
      let [name, ...rest] = (title ?? "").replace(/\s+/g, " ").split(" — ");
      if (name.length > MAX_TITLE) { name = ""; rest = []; } else if (title !== null) out.pop();
      const links = (parts[i + 1] ?? "").trim();
      const hrefs = links.length < MAX_LINE && LINKS.test(links) ? [...links.matchAll(/\]\(([^)\s]{0,500})\)/g)].map((m) => m[1]) : [];
      if (hrefs.length) i++;
      out.push([`{% card ${described(rest)}${attribute("title", name)}variant="model-card" %}`, text, "", ...hrefs.map((href) => `{% button ${attribute("href", href)}/%}`), "{% /card %}"].join("\n"));
      title = null;
      continue;
    }
    const linked = text.startsWith("[") && text.length < MAX_LINE ? text.replace(/\s+/g, " ").match(/^\[([^\]]{1,200})\]\(([^)\s]{1,300})\) — (.{1,4000})$/) : null;
    if (linked?.[2].includes(MODEL_PATH)) {
      out.push(`{% card ${described(linked[3].split(" — "))}${attribute("href", linked[2])}${attribute("title", linked[1])}variant="model" /%}`);
      title = null;
      continue;
    }
    title = text && text.length < MAX_LINE && /^[^#>{<[*|]/.test(text) ? text : null;
    out.push(parts[i]);
  }
  return out.join("\n\n");
}
