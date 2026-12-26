// Reads the dated sections of the Gemini API changelog. No network and no database here, so
// scripts/gemini-changelog.test.ts can hold it against the forms Google has used.

const ORIGIN = "https://aistudio.google.com";
const PAGE = `${ORIGIN}/docs/changelog`;

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

// "## May 7, 2026", later "## December 18, 2026 {#12-18-2026}", and once "## December 13 2023 {#12-13-23}".
const HEADING = new RegExp(`^##\\s+((${MONTHS.join("|")})\\s+(\\d{1,2}),?\\s+(\\d{4}))\\s*(?:\\{#([^}\\s]+)\\})?\\s*$`, "i");

// The start of any heading. "##May 7" without its space is a slip of the same kind; "#7" is text.
const ANY_HEADING = /^ {0,3}(?:(#(?=\s)|#{2,6})|<h([1-6])\b)/i;
const DATE_WORDS = new RegExp(`\\b(?:${MONTHS.map((month) => `${month}|${month.slice(0, 3)}`).join("|")}|sept|(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?|20\\d\\d|\\d{1,2}(?:st|nd|rd|th)?)\\b`, "gi");

/** "28 Feb 2026", "2026-02-28": a heading of nothing but a date, which "2.0" is not. */
function isOnlyDate(heading: string): boolean {
  const words = heading.replace(/<[^>]*>|\{[^}]*\}/g, " ");
  return /[a-z]|20\d\d/i.test(words) && !/[\p{L}\p{N}]/u.test(words.replace(DATE_WORDS, " "));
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

const unreadable = (line: string) => new Error(`Gemini API changelog: cannot read the heading "${line.trim().slice(0, 80)}", so nothing of the page was stored`);

function titleOf(body: string, dateLabel: string): string {
  const named = [...body.matchAll(/^[*-]\s+\*\*([\s\S]+?)\*\*/gm)].map((match) => plainHeadline(match[1]!)).filter(Boolean);
  if (!named.length) return `Gemini API changes, ${dateLabel}`;
  return named.length === 1 ? named[0]! : `${named[0]} and ${named.length - 1} more`;
}

/**
 * The days of the page. It throws on a heading it cannot read, and nothing of the page is stored: read as text, such a
 * heading would put its news under the day above it. That is any other heading of the days' level or above, except the
 * title of the page, and a lower one that is only a date.
 */
export function parseChangelog(md: string): ChangelogSection[] {
  const found: Array<{ label: string; day: Date; anchor?: string; lines: string[] }> = [];
  let current: (typeof found)[number] | undefined, code = false;
  for (const line of md.split(/\r?\n/)) {
    const heading = HEADING.exec(line.trim());
    if (heading) {
      const month = MONTHS.indexOf(heading[2]!.toLowerCase()), day = new Date(Date.UTC(Number(heading[4]), month, Number(heading[3])));
      // 29 February of a common year would become 1 March.
      if (day.getUTCMonth() !== month) throw unreadable(line);
      current = found.find((section) => section.day.getTime() === day.getTime());
      if (!current) found.push((current = { label: heading[1]!.replace(/\s+/g, " "), day, anchor: heading[5], lines: [] }));
      code = false;
      continue;
    }
    if (/^\s*(?:`{3,}[^`]*|~{3,}.*)$/.test(line)) code = !code;
    const [, marks, tag] = ANY_HEADING.exec(line) ?? [], level = marks?.length ?? Number(tag);
    // In a block of code, "# install" is a comment.
    if (level && (isOnlyDate(line) || (!code && (level === 2 || (level === 1 && current))))) throw unreadable(line);
    current?.lines.push(line);
  }
  return found.flatMap(({ label, day, anchor, lines }) => {
    // The page links to its own site without the address, which leads nowhere from here.
    const body = lines.join("\n").trim().replace(/\]\(\/(?!\/)/g, `](${ORIGIN}/`);
    if (!body) return [];
    return [{ id: day.toISOString().slice(0, 10), publishedAt: day, title: titleOf(body, label), body, url: anchor ? `${PAGE}#${anchor}` : PAGE }];
  });
}
