import type { Event } from "@/lib/db/schema";
import { webLink } from "@/lib/web-link";

// The release ladder: which stored rows make a version, and what the page shows of each.
//
// The page is rendered per request by a Lambda function whose response may not exceed 6 MB. On 2026-12-20 the full
// notes of 50 versions, rendered from Markdown, came to 7.8 MB of HTML: every reader that did not ask for gzip, the
// deploy smoke test among them, received HTTP 500. What Markdown renders to has no bound that can be computed before
// rendering it (a reference link expands to its whole destination each time it is used), so the notes are shown as
// plain text, and the text is charged against one budget for the page before anything is rendered.

/** What the ladder reads of one stored row. `bodyMd` is the start of the notes; `bodyCut` says they go on. */
export type ReleaseRow = Pick<Event, "id" | "source" | "title" | "url" | "externalId" | "bodyMd" | "publishedAt" | "detectedAt"> & { bodyCut: boolean };

export interface ReleaseGroup {
  version: string;
  events: ReleaseRow[];
  /** The first day a source states. null when none does: the day we first saw a version is not its release. */
  date: Date | null;
  latest: Date | null;
}

/** What one entry shows. Every string in it has been charged to the page's budget. */
export interface EntryView {
  id: number;
  source: string;
  url: string | null;
  title: string;
  lines: string[];
  /** The notes go on past what is shown. */
  more: boolean;
  /** The source, in the same version, whose notes hold these notes (and whose entry shows them, unless
   * `sameHidden`). `apart` counts the lines of this entry that the other lacks; they are this entry's `lines`, unless the budget had no room for them. `sameHidden` says
   * that some line of this entry is on the page neither here nor under the other entry, so the page must not say the
   * other entry shows these notes. */
  sameAs: string | null;
  apart: number;
  sameHidden: boolean;
}
export interface GroupView {
  version: string;
  date: Date | null;
  sources: string[];
  entries: EntryView[];
}

/** Version groups on one page. All stored versions have a page; only the notes of the page shown are read. */
export const VERSIONS_PER_PAGE = 15;
/** Characters of each note that the page's query reads. */
export const RELEASE_NOTE_CHARS = 6000;
/**
 * Bytes that the page's stored text may add to the response, counted by pageCost. With the fixed markup of its
 * entries this keeps the whole page near 2 MB at worst: a third of the limit, because the function's adapter may
 * encode the body again on the way out.
 */
export const PAGE_BUDGET = 1_000_000;
/** What one line of notes adds beyond its text: its list item, in the HTML (29 bytes) and in the inline copy (about
 * 90 with the reference the framework adds when it sends a long list in parts), with room to spare. */
const LINE_COST = 160;
const MAX_LINES = 40, MAX_HEADINGS = 10, MAX_LINE_CHARS = 300, MAX_TITLE_CHARS = 120, MAX_URL_CHARS = 300, MAX_VERSION_CHARS = 80;

/**
 * An upper bound on the bytes a piece of text adds to the page. Text is sent twice: escaped in the HTML, and again in
 * the inline copy the framework adds for hydration, where it is escaped a second way. The costliest character is "&":
 * five bytes in the HTML and six in the inline copy. Ten bytes on top of both plain copies covers each such character.
 */
export function pageCost(text: string): number {
  let bytes = 0, special = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    bytes += c < 0x80 ? 1 : c < 0x800 ? 2 : 3;
    if (c === 38 || c === 60 || c === 62 || c === 34 || c === 39 || c === 92) special++;
  }
  // One more for a text that opens with "$", which the inline copy writes twice.
  return 2 * bytes + 10 * special + 1;
}

// ---- Versions ----------------------------------------------------------------

// Bounded on purpose: a version is shown in two headings and used as a key, and it comes from stored text.
const VERSION_RE = /(?<!\d)(\d{1,9}\.\d{1,9}\.\d{1,9}(?!\d)(?:-[a-z0-9.]+)?)/i;

/** The version a row is for: from its title, else from its external id. A version too long to be one is none. */
export function extractVersion(ev: Pick<ReleaseRow, "title" | "externalId">): string | null {
  const version = ev.title.match(VERSION_RE)?.[1] ?? ev.externalId?.match(VERSION_RE)?.[1];
  return version && version.length <= MAX_VERSION_CHARS ? version : null;
}

/** Source display order within a group: npm first, then CHANGELOG, then GitHub. */
function sourceRank(source: string): number {
  if (source.includes("npm")) return 0;
  if (source.includes("changelog")) return 1;
  return 2;
}

export function groupByVersion(rows: ReleaseRow[]): ReleaseGroup[] {
  const groups = new Map<string, ReleaseGroup>();

  for (const ev of rows) {
    const version = extractVersion(ev);
    if (!version) continue;

    const existing = groups.get(version);
    const published = ev.publishedAt, seen = published ?? ev.detectedAt;

    if (!existing) {
      groups.set(version, {
        version,
        events: [ev],
        date: published,
        latest: seen,
      });
      continue;
    }

    existing.events.push(ev);
    if (published && (!existing.date || published.getTime() < existing.date.getTime())) existing.date = published;
    if (seen && (!existing.latest || seen.getTime() > existing.latest.getTime())) existing.latest = seen;
  }

  for (const g of groups.values()) {
    g.events.sort((a, b) => sourceRank(a.source) - sourceRank(b.source));
  }

  // Order the ladder by VERSION, not by timestamp. Sorting by "newest event in
  // the group" made the order depend on when we happened to scrape each row —
  // claude_code_changelog carries no upstream publish date at all, so its groups
  // sorted by detection time and a bulk re-ingest reshuffled the whole page into
  // an arbitrary order. A release ladder that is not in version order is not a
  // ladder. Timestamp remains the tie-breaker for versions that compare equal.
  return Array.from(groups.values()).sort((a, b) => {
    const byVersion = compareVersionsDesc(a.version, b.version);
    if (byVersion !== 0) return byVersion;
    return (b.latest?.getTime() ?? 0) - (a.latest?.getTime() ?? 0);
  });
}

/** "0.181.0-alpha.23": everything behind a hyphen is on its way to a release, not one. */
export const isPrerelease = (version: string) => version.includes("-");

/**
 * SemVer-ish descending comparison. Numeric segments compare numerically;
 * a release outranks any prerelease of the same version ("0.148.0" >
 * "0.148.0-alpha.11"), and prerelease identifiers compare per SemVer §11
 * (numeric identifiers below alphanumeric ones, field by field).
 */
function compareVersionsDesc(a: string, b: string): number {
  const parse = (v: string) => {
    const [core, ...rest] = v.split("-");
    const nums = core!.split(".").map((n) => Number.parseInt(n, 10) || 0);
    return { nums, pre: rest.join("-") };
  };
  const pa = parse(a);
  const pb = parse(b);

  for (let i = 0; i < Math.max(pa.nums.length, pb.nums.length); i++) {
    const d = (pb.nums[i] ?? 0) - (pa.nums[i] ?? 0);
    if (d !== 0) return d;
  }

  // Same core version: a release beats a prerelease.
  if (!pa.pre && pb.pre) return -1;
  if (pa.pre && !pb.pre) return 1;
  if (!pa.pre && !pb.pre) return 0;

  const fa = pa.pre.split(".");
  const fb = pb.pre.split(".");
  for (let i = 0; i < Math.max(fa.length, fb.length); i++) {
    const x = fa[i];
    const y = fb[i];
    if (x === undefined) return -1; // fewer fields sorts lower → later in desc
    if (y === undefined) return 1;
    const nx = /^\d+$/.test(x) ? Number(x) : null;
    const ny = /^\d+$/.test(y) ? Number(y) : null;
    if (nx !== null && ny !== null) {
      if (nx !== ny) return ny - nx;
    } else if (nx !== null) {
      return 1; // numeric identifiers have lower precedence
    } else if (ny !== null) {
      return -1;
    } else if (x !== y) {
      return x < y ? 1 : -1;
    }
  }
  return 0;
}

// ---- Notes as plain text ------------------------------------------------------

/** At most `max` characters of `text`, cut between characters and marked when cut. */
function clip(text: string, max: number): { text: string; cut: boolean } {
  if (text.length <= max) return { text, cut: false };
  const chars = Array.from(text.slice(0, max * 2 + 2));
  if (chars.length <= max) return { text, cut: false };
  return { text: chars.slice(0, max).join("").trimEnd() + "…", cut: true };
}

// Stands in for a code span while the rest of the line is read. Stored text cannot hold it.
const HOLD = "\x00";

const TAG = /<\/?(?:a|abbr|b|blockquote|br|code|dd|del|details|div|dl|dt|em|h[1-6]|hr|i|ins|kbd|li|mark|ol|p|picture|pre|q|s|samp|small|source|span|strong|sub|summary|sup|table|tbody|td|tfoot|th|thead|tr|u|ul|var|video)(?:\s[^<>]{0,300})?\/?>/gi;
const ENTITY: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", apos: "'", nbsp: " " };
/**
 * One line of a note as plain text. `text` is "" when the line holds nothing to read (a rule, a table border);
 * `dropped` says an image, a video or the text behind an unclosed comment was left out. Code spans keep their text exactly: release notes name flags,
 * tags and identifiers in them, and those hold the characters Markdown uses for emphasis, links and HTML. Only the
 * tags HTML defines are removed: `<Enter>` and `List<String>` are text. Every pattern here is bounded, stops at its
 * own opening character, or consumes the rest of the line on its first match, so no line takes long to read.
 */
function plainLine(raw: string): { text: string; cut: boolean; dropped: boolean } {
  // Nothing to read in a line with no letter or digit: most such lines are blank, and a note may hold thousands.
  if (!/[\p{L}\p{N}]/u.test(raw)) return { text: "", cut: false, dropped: false };
  const spans: string[] = [];
  let dropped = false;
  const text = raw
    .replaceAll(HOLD, "")
    .replace(/`([^`]*)`/g, (_, code: string) => HOLD + String(spans.push(code) - 1) + HOLD)
    .replace(/^\s*(?:>\s?)*/, "")
    .replace(/^\s*(?:#{1,6}\s+|[-*+]\s+|\d{1,9}[.)]\s+)/, "")
    .replace(/!\[[^\][]{0,300}\]\([^)\s[]{0,500}(?:\s+"[^"]{0,200}")?\)/g, () => {
      dropped = true;
      return " ";
    })
    .replace(/\[([^\][]{1,300})\]\([^)\s[]{0,500}(?:\s+"[^"]{0,200}")?\)/g, "$1")
    .replace(/\[([^\][]{1,300})\]\[[^\][]{0,100}\]/g, "$1")
    .replace(/<(https?:\/\/[^<>\s]{1,300})>/g, "$1")
    // One pattern for every comment: a whole one is removed, and the first unclosed one takes the rest of the line
    // with it, so a line of many unclosed openers is read once and not once for each.
    .replace(/<!--(?:-?>|[^]*?-->|([^]*)$)/g, (_all, tail?: string) => {
      if (tail !== undefined) dropped = true;
      return " ";
    })
    .replace(/<(?:img|picture|video)(?:\s[^<>]{0,300})?\/?>/gi, () => {
      dropped = true;
      return " ";
    })
    .replace(TAG, " ")
    .replace(/\*\*(?=\S)([^*]+?)(?<=\S)\*\*/g, "$1")
    .replace(/(^|[\s(])__(?=\S)([^_]+?)(?<=\S)__(?=$|[\s).,;:!?])/g, "$1$2")
    .replace(/(^|[\s(])\*(?=\S)([^*]+?)(?<=\S)\*/g, "$1$2")
    .replace(/(^|[\s(])_(?=\S)([^_]+?)(?<=\S)_(?=$|[\s).,;:!?])/g, "$1$2")
    .replace(/\\([\\`*_{}[\]()#+\-.!<>|~])/g, "$1")
    .replace(/&(amp|lt|gt|quot|#39|apos|nbsp);/g, (_, name: string) => ENTITY[name]!)
    .split(HOLD)
    .map((part, i) => (i % 2 === 1 ? (spans[Number(part)] ?? "") : part))
    .join("")
    .replace(/[\s\p{Cc}]+/gu, " ")
    .trim();
  if (!/[\p{L}\p{N}]/u.test(text)) return { text: "", cut: false, dropped };
  return { ...clip(text, MAX_LINE_CHARS), dropped };
}

// A line that opens a comment the way a block of HTML opens: at the start of the line, or of the text of a quote or
// list item, behind at most three spaces (five or more after a list marker make it code). Each alternative opens with
// a different character and every repeat is bounded, so the pattern is linear.
const OPENS_COMMENT = /^ {0,3}(?:> {0,4}|(?:[-*+]|\d{1,9}[.)]) {1,4})*<!--/;
/** Where the last comment on a line opens, if it does not close on that line; -1 otherwise. A code span is text. */
function unclosedComment(line: string): number {
  const read = line.replace(/`[^`]*`/g, (span) => " ".repeat(span.length));
  const at = read.lastIndexOf("<!--");
  return at >= 0 && read.indexOf("-->", at) < 0 ? at : -1;
}

// A fence that opens a code block, behind quote marks and list markers as a comment may stand. After backticks the rest
// of the line holds none: with one, it is a code span ("```like this```") and the line is text.
const OPENS_FENCE = /^(\s*)((?:> {0,4}|(?:[-*+]|\d{1,9}[.)]) {1,4})*)(`{3,}(?=[^`]*$)|~{3,})/;
const CLOSES_FENCE = /^(\s*(?:>\s*|(?:[-*+]|\d{1,9}[.)])\s+)*)(`{3,}|~{3,})\s*$/;
const LINK_DEFINITION = /^\s{0,3}\[[^\][]{1,300}\]:\s/;
// What stands before the text of a line: quote marks and list markers, "<li>" among them. It matches every line, with ""
// where nothing does.
const LEAD = /^\s*(?:>\s*|(?:[-*+]|\d{1,9}[.)])(?:\s+|$)|<li>\s*)*/;
// Text that no line continues: none, a heading, a table row, a comment, a rule or the line drawn under a heading.
const ALONE = /^(?:$|#{1,6}(?:\s|$)|\||<!--|([-*_=])(?:\s*\1)*\s*$)/;

/**
 * The lines of a note as plain text: at most MAX_LINES of them, and besides those at most MAX_HEADINGS headings.
 * A line here is a bullet or a paragraph: where the source wrapped it over several lines, they are joined.
 * `more` says the note holds more than is returned: the query cut it (`cut`), lines or a long line were left out, or
 * it holds fenced code, an image or a video. `headings` are the lines that were Markdown headings ("What's changed");
 * they are counted apart so that a copy of the same notes under a heading is the fuller one, not a different one.
 * A comment that opens a line and closes on a later one is not shown, as on the source's own page; what follows its
 * end on the closing line is text again. A comment left open in the middle of a line is read the same way, and the
 * note then says it holds more: the source's page shows such a line as text unless the comment closes in the same
 * paragraph, and this reader ends the paragraph where the comment opens. Known limit, on the side of showing: where
 * the source's page would go on hiding text after a "-->" that Markdown escaped, this reader shows it.
 */
export function noteLines(bodyMd: string | null, cut = false): { lines: string[]; more: boolean; headings: string[] } {
  if (!bodyMd) return { lines: [], more: false, headings: [] };
  const raw = bodyMd.split(/\r?\n/);
  // A note cut by the query ends in the middle of a line: that line is not shown.
  const partial = cut && raw.length > 1 ? raw.pop()! : null;
  // `open` says the next line may continue the last block. `item` is where the text of the last list item starts.
  const blocks: string[] = [];
  let more = cut, fence: { run: string; marked: boolean; within: number } | null = null, comment = false, open = false, item = 0;
  for (let each of raw) {
    // Text that stands where the source's page prints HTML as it is: there an opened comment runs on.
    let html = false;
    if (comment) {
      const end = each.indexOf("-->");
      if (end < 0) continue;
      comment = false;
      html = true;
      each = each.slice(end + 3);
    }
    if (fence) {
      // It closes on a run of the same mark that is at least as long, stands alone and is less than four spaces past the
      // text the block stands in: further in, the run is a line of the code. Quote marks and list markers may stand
      // before it only where they stood before the one that opened the block.
      const [, before, run] = each.match(CLOSES_FENCE) ?? [];
      if (run?.startsWith(fence.run) && before!.length < fence.within && (fence.marked || !before!.trim())) fence = null;
      continue;
    }
    // Four spaces make code of a fence too, unless they are the indentation of the list item it stands in.
    const [, indent, lead, run] = each.match(OPENS_FENCE) ?? [];
    if (run && indent!.length < item + 4) {
      fence = { run, marked: lead !== "", within: (lead ? indent!.length + lead.length : Math.min(indent!.length, item)) + 4 };
      more = true;
      open = false;
      continue;
    }
    const at = unclosedComment(each);
    if (at >= 0) {
      // Opened in the middle of a line, it may be text on the source's page: what is hidden from here on is said.
      if (!html && !OPENS_COMMENT.test(each)) more = true;
      comment = true;
      each = each.slice(0, at);
    }
    // A link definition is not shown. One that continues a paragraph is text of it.
    if (!open && LINK_DEFINITION.test(each)) continue;
    const before = each.match(LEAD)![0], marked = before.trim() !== "", alone = html || ALONE.test(each.slice(before.length));
    if (open && !marked && !alone) {
      blocks[blocks.length - 1] += " " + each.trim();
    } else {
      blocks.push(each);
      if (marked) item = before.length;
      else if (/^\S/.test(each)) item = 0;
    }
    open = !alone && !comment;
  }
  // The last block of a cut note may go on in the line that is not shown: then it is not shown in part.
  if (partial !== null && open && blocks.length > 1 && !/\S/.test(partial.match(LEAD)![0])) blocks.pop();

  const lines: string[] = [], headings: string[] = [];
  for (const block of blocks) {
    const line = plainLine(block);
    if (line.dropped) more = true;
    if (!line.text) continue;
    const heading = /^\s{0,3}#{1,6}\s/.test(block);
    if (heading && headings.length === MAX_HEADINGS) {
      more = true;
      continue;
    }
    if (!heading && lines.length - headings.length === MAX_LINES) {
      more = true;
      break;
    }
    lines.push(line.text);
    if (heading) headings.push(line.text);
    if (line.cut) more = true;
  }
  // A comment that never closes hides the rest of the note: say that there is more.
  if (comment) more = true;
  return { lines, more, headings };
}

// ---- What the page shows ------------------------------------------------------

/**
 * The ladder as the page shows it, with all stored text charged to one budget (see PAGE_BUDGET and pageCost).
 * Charged first, for every version and entry, is what identifies it: the version, the link and the title. They are
 * short enough that 50 versions of 150 entries always fit. The notes take what is left, newest version first; where the
 * budget ends, an entry is marked as shortened and keeps its link. Within a version, two sources often carry the same
 * notes under a different heading: an entry whose lines, headings aside, are all but one or two in another entry's
 * notes is not shown again. It names that entry and shows every line of its own that the other lacks, a heading
 * included, so that no line of it is left unsaid. If a line of it is then on the page neither here nor under the entry
 * it names, it says so and says it is shortened. An entry with lines of its own names only an entry whose notes were
 * read to their end: "apart from" says the other notes lack those lines, which only a whole reading can say.
 */
export function ladderView(groups: ReleaseGroup[], budget: number = PAGE_BUDGET): GroupView[] {
  let left = budget;
  const spend = (cost: number) => {
    if (cost > left) return false;
    left -= cost;
    return true;
  };
  // A version is sent in two headings and a key, and once more in the name of each entry's link.
  for (const g of groups) left -= (3 + g.events.length) * pageCost(g.version);

  const views = groups.map((g): GroupView => ({
    version: g.version,
    date: g.date,
    sources: Array.from(new Set(g.events.map((e) => e.source))),
    entries: g.events.map((ev): EntryView => {
      const link = webLink(ev.url), url = link && link.length <= MAX_URL_CHARS ? link : null;
      const title = clip(ev.title.replace(/[\s\p{Cc}]+/gu, " ").trim(), MAX_TITLE_CHARS).text;
      return {
        id: ev.id,
        source: ev.source,
        url: url && spend(pageCost(url)) ? url : null,
        title: spend(pageCost(title)) ? title : "",
        lines: [],
        more: false,
        sameAs: null,
        apart: 0,
        sameHidden: false,
      };
    }),
  }));

  groups.forEach((g, at) => {
    const notes = g.events.map((ev) => noteLines(ev.bodyMd, ev.bodyCut));
    // The fullest notes first, so that a shorter copy of them is the one shown as "the same".
    const order = notes.map((_, i) => i).sort((a, b) => notes[b]!.lines.length - notes[a]!.lines.length || a - b);
    const kept: number[] = [], show = notes.map((note) => note.lines), twins = new Map<number, number>();
    for (const i of order) {
      const lines = notes[i]!.lines, titles = new Set(notes[i]!.headings);
      // Whether two notes are the same is decided on what they say changed: the lines that are not headings.
      const body = lines.filter((l) => !titles.has(l)).length;
      const apart = (k: number) => {
        const has = new Set(notes[k]!.lines);
        return lines.filter((l) => !has.has(l));
      };
      const twin = kept.find((k) => {
        const differ = apart(k).filter((l) => !titles.has(l)).length;
        return body > 0 && differ <= 2 && body >= 3 * differ && (apart(k).length === 0 || !notes[k]!.more);
      });
      if (twin === undefined) {
        kept.push(i);
        continue;
      }
      show[i] = apart(twin);
      twins.set(i, twin);
      Object.assign(views[at]!.entries[i]!, { sameAs: g.events[twin]!.source, apart: show[i]!.length });
    }
    views[at]!.entries.forEach((entry, i) => {
      entry.more = notes[i]!.more;
      // The lines that set an entry apart from its twin are shown together or counted, never in part.
      if (entry.sameAs) {
        if (spend(show[i]!.reduce((cost, line) => cost + LINE_COST + pageCost(line), 0))) entry.lines = show[i]!;
        else entry.more = true;
        return;
      }
      for (const line of show[i]!) {
        if (!spend(LINE_COST + pageCost(line))) {
          entry.more = true;
          break;
        }
        entry.lines.push(line);
      }
    });
    // "Shown under X" is only true of the lines X shows. Where a line of this entry is on the page neither among its
    // own lines nor among X's, the entry is cut too, and does not say that X shows its notes.
    for (const [i, twin] of twins) {
      const entry = views[at]!.entries[i]!, onPage = new Set([...entry.lines, ...views[at]!.entries[twin]!.lines]);
      if (notes[i]!.lines.some((line) => !onPage.has(line))) Object.assign(entry, { more: true, sameHidden: true });
    }
  });
  return views;
}
