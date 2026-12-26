// Reads the dated sections of the Gemini API changelog. No network and no database here, so
// scripts/gemini-changelog.test.ts can hold it against the forms Google has used.

const ORIGIN = "https://aistudio.google.com";
const PAGE = `${ORIGIN}/docs/changelog`;

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

// "## May 7, 2026", later "## December 18, 2026 {#12-18-2026}", and once "## December 13 2023 {#12-13-23}".
const HEADING = new RegExp(`^ {0,3}##\\s+((${MONTHS.join("|")})\\s+(\\d{1,2}),?\\s+(\\d{4}))\\s*(?:\\{#([^}\\s]+)\\})?\\s*$`, "i");

// The start of any heading. "##May 7" without its space is a slip of the same kind; "#7" is text.
const ANY_HEADING = /^ {0,3}(?:(#(?=\s)|#{2,6})|<h([1-6])\b)/i;
// A line of text with a line of "-" or "=" right under it is a heading too. Under a point of a list, that line is a rule.
const UNDERLINE = /^ {0,3}(?:-+|=+)\s*$/, TEXT = /^ {0,3}(?!(?:[-*+]|\d+[.)])\s|[#>|])\S/;
/** The marks of a block of code, and what follows them. One may open on the line of a point or a quote, and closes on a line of its own. */
const FENCE_OPENS = /^\s*(?:(?:[-*+>]|\d{1,9}[.)])\s*)*(`{3,}|~{3,})(.*)$/, FENCE_CLOSES = /^[\s>]*(`{3,}|~{3,})\s*$/;

const DATE_WORD = new RegExp(`^(?:${MONTHS.map((month) => `${month}|${month.slice(0, 3)}`).join("|")}|sept|(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?|20\\d\\d|\\d{1,2}(?:st|nd|rd|th)?)$`, "i");

/** "2026-02-28: changes", "12/16/26", "28 Feb": a heading that begins with a day or is nothing but a date, which "2.0" is not. */
function startsWithDate(heading: string): boolean {
  const text = heading.replace(/<[^>]*>|\{[^}]*\}/g, " "), words = text.match(/[\p{L}\p{N}]+/gu) ?? [], end = words.findIndex((word) => !DATE_WORD.test(word));
  const date = end < 0 ? words : words.slice(0, end);
  return /^[^\p{L}\p{N}]*\d{1,4}\/\d{1,2}\/\d{2,4}(?!\d)/u.test(text) || /[a-z]|20\d\d/i.test(date.join(" ")) && (end < 0 || (date.length > 1 && date.some((word) => /^\d{1,2}(?!\d)/.test(word))));
}

export interface ChangelogSection {
  /** The day, "2026-12-18": one section per day, so it is also the stored id. */
  id: string;
  publishedAt: Date;
  /** What the day brought, from its first point; the date when no point has a name. */
  title: string;
  body: string;
  url: string;
}

/** "Gemini Helium (`gemini-helium`) generally available (GA)" without the parts in brackets that repeat it. */
const plainHeadline = (text: string) =>
  text
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\s*\((?:`[^`]*`|GA)\)/g, "")
    .replace(/[`*]/g, "")
    .replace(/\s+/g, " ")
    .replace(/[:.\s]+$/, "")
    .trim();

const unreadable = (line: string, what = "read the heading") => new Error(`Gemini API changelog: cannot ${what} "${line.trim().slice(0, 80)}", so nothing of the page was stored`);

function titleOf(body: string, dateLabel: string): string {
  const named = [...body.matchAll(/^[*-]\s+\*\*([\s\S]+?)\*\*/gm)].map((match) => plainHeadline(match[1]!)).filter(Boolean);
  if (!named.length) return `Gemini API changes, ${dateLabel}`;
  return named.length === 1 ? named[0]! : `${named[0]} and ${named.length - 1} more`;
}

/**
 * The days of the page. It throws on a heading it cannot read, and nothing of the page is stored: read as text, such a
 * heading would put its news under the day above it. That is any other heading of the days' level or above, except the
 * title of the page, and a lower one that begins with a date. In a block of code nothing is a heading, but a day of the
 * page there means that the end of the code was missed: every line that reads as a day begins one, or the page is refused.
 */
export function parseChangelog(md: string): ChangelogSection[] {
  const found: Array<{ label: string; day: Date; anchor?: string; lines: string[] }> = [];
  let current: (typeof found)[number] | undefined, code: { marks: string; line: string } | null = null, above = "";
  for (const line of md.split(/\r?\n/)) {
    const [, marks = "", rest = ""] = FENCE_OPENS.exec(line) ?? [], under = above;
    above = line;
    if (code || (marks && !(marks[0] === "`" && rest.includes("`")))) {
      if (!code) code = { marks, line };
      else if (HEADING.test(line)) throw unreadable(line, "tell from code the heading");
      else if (FENCE_CLOSES.exec(line)?.[1].startsWith(code.marks)) code = null;
      above = "";
      current?.lines.push(line);
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      const month = MONTHS.indexOf(heading[2]!.toLowerCase()), day = new Date(Date.UTC(Number(heading[4]), month, Number(heading[3])));
      // 29 February of a common year would become 1 March.
      if (day.getUTCMonth() !== month) throw unreadable(line);
      current = found.find((section) => section.day.getTime() === day.getTime());
      if (!current) found.push((current = { label: heading[1]!.replace(/\s+/g, " "), day, anchor: heading[5], lines: [] }));
      continue;
    }
    // Before the first day, an underlined line is the title of the page or stands in its front matter.
    const underlined = UNDERLINE.test(line) && TEXT.test(under), [, hashes, tag] = ANY_HEADING.exec(line) ?? [];
    const text = underlined ? under : line, level = underlined ? 1 : hashes?.length ?? Number(tag);
    if (level && (level === 2 || (level === 1 && current) || startsWithDate(text))) throw unreadable(text);
    current?.lines.push(line);
  }
  if (code) throw unreadable(code.line, "find the end of the code");
  return found.flatMap(({ label, day, anchor, lines }) => {
    // The page links to its own site without the address, which leads nowhere from here.
    const body = lines.join("\n").trim().replace(/\]\(\/(?!\/)/g, `](${ORIGIN}/`);
    if (!body) return [];
    return [{ id: day.toISOString().slice(0, 10), publishedAt: day, title: titleOf(body, label), body, url: anchor ? `${PAGE}#${anchor}` : PAGE }];
  });
}
