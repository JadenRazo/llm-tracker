// Reads the dated sections of the Gemini API changelog. No network and no database here, so
// scripts/gemini-changelog.test.ts can hold it against the forms Google has used.

const ORIGIN = "https://aistudio.google.com";
const PAGE = `${ORIGIN}/docs/changelog`;

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

// "## May 7, 2026", later "## December 18, 2026 {#12-18-2026}", and once "## December 13 2023 {#12-13-23}".
const HEADING = new RegExp(`^##\\s+((${MONTHS.join("|")})\\s+(\\d{1,2}),?\\s+(\\d{4}))\\s*(?:\\{#([^}\\s]+)\\})?\\s*$`, "i");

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

function titleOf(body: string, dateLabel: string): string {
  const named = [...body.matchAll(/^[*-]\s+\*\*([\s\S]+?)\*\*/gm)].map((match) => plainHeadline(match[1]!)).filter(Boolean);
  if (!named.length) return `Gemini API changes, ${dateLabel}`;
  return named.length === 1 ? named[0]! : `${named[0]} and ${named.length - 1} more`;
}

export function parseChangelog(md: string): ChangelogSection[] {
  const found: Array<{ label: string; day: Date; anchor?: string; lines: string[] }> = [];
  for (const line of md.split(/\r?\n/)) {
    const heading = HEADING.exec(line.trim());
    if (heading) {
      const day = new Date(Date.UTC(Number(heading[4]), MONTHS.indexOf(heading[2]!.toLowerCase()), Number(heading[3])));
      found.push({ label: heading[1]!.replace(/\s+/g, " "), day, anchor: heading[5], lines: [] });
    } else found.at(-1)?.lines.push(line);
  }
  return found.flatMap(({ label, day, anchor, lines }) => {
    // The page links to its own site without the address, which leads nowhere from here.
    const body = lines.join("\n").trim().replace(/\]\(\/(?!\/)/g, `](${ORIGIN}/`);
    if (!body) return [];
    return [{ id: day.toISOString().slice(0, 10), publishedAt: day, title: titleOf(body, label), body, url: anchor ? `${PAGE}#${anchor}` : PAGE }];
  });
}
