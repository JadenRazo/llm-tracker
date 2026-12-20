import type { Event } from "@/lib/db/schema";
import { getSource } from "@/components/sources";

/** What one entry of the release ladder reads. */
export type ReleaseRow = Pick<
  Event,
  "id" | "source" | "title" | "url" | "externalId" | "bodyMd" | "publishedAt" | "detectedAt"
>;

/**
 * Raw characters of each row's notes and title that the releases page fetches,
 * and the longest link it renders. With the page's row limit these bound the
 * size of the page whatever the notes hold: see the note on the page.
 */
export const RELEASE_NOTE_CHARS = 2000;
export const RELEASE_TITLE_CHARS = 300;
const MAX_URL_CHARS = 2048;
const MAX_LINES = 10;
const MAX_LINE_CHARS = 280;

/**
 * One line of a note as plain text, or "" when the line holds nothing to read (a rule, a table border, a link
 * definition). Code spans keep their text exactly: release notes name flags, tags and identifiers in them, and those
 * hold the same characters Markdown uses for emphasis and HTML.
 */
function plainLine(line: string): string {
  if (/^\s{0,3}\[[^\]]+\]:\s/.test(line)) return "";
  const text = line
    .replace(/^\s*(?:>\s?)*/, "")
    .replace(/^\s*(?:#{1,6}\s+|[-*+]\s+|\d+[.)]\s+)/, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\[[^\]]*\]/g, "$1")
    .split(/(`[^`]*`)/)
    .map((part, i) =>
      i % 2 === 1
        ? part.slice(1, -1)
        : part
            .replace(/<!--.*?-->|<\/?[a-zA-Z][^>]*>/g, " ")
            .replace(/\*\*([^*]+)\*\*/g, "$1")
            .replace(/(^|[\s(])__([^_]+)__(?=$|[\s).,;:!?])/g, "$1$2")
            .replace(/(^|[\s(])\*([^*]+)\*/g, "$1$2")
            .replace(/(^|[\s(])_([^_]+)_(?=$|[\s).,;:!?])/g, "$1$2")
            .replace(/\\([\\`*_{}[\]()#+\-.!<>|~])/g, "$1"),
    )
    .join("")
    .replace(/\s+/g, " ")
    .trim();
  if (!/[\p{L}\p{N}]/u.test(text)) return "";
  const chars = Array.from(text);
  return chars.length > MAX_LINE_CHARS ? chars.slice(0, MAX_LINE_CHARS).join("").trimEnd() + "…" : text;
}

/**
 * The first lines of a release note as plain text: one string per line of the
 * note, Markdown and HTML removed, fenced code left out. `more` says that the
 * note goes on past what is returned.
 */
export function noteLines(bodyMd: string | null): { lines: string[]; more: boolean } {
  if (!bodyMd) return { lines: [], more: false };
  const cut = bodyMd.length >= RELEASE_NOTE_CHARS;
  const raw = bodyMd.slice(0, RELEASE_NOTE_CHARS).replace(/```[\s\S]*?(?:```|$)/g, "\n").split("\n");
  // A note cut by the query ends in the middle of a line: that line is not shown.
  if (cut && raw.length > 1) raw.pop();
  const lines = raw.map(plainLine).filter(Boolean);
  return { lines: lines.slice(0, MAX_LINES), more: cut || lines.length > MAX_LINES };
}

/**
 * One source's entry for a version: where it came from, a link to it, and the
 * first lines of its notes as plain text. The notes are not rendered as
 * Markdown: what Markdown renders to has no bound, and this page has one.
 */
export function ReleaseEntry({ event }: { event: ReleaseRow }) {
  const meta = getSource(event.source);
  const { lines, more } = noteLines(event.bodyMd);
  const url = event.url && event.url.length <= MAX_URL_CHARS ? event.url : null;
  return (
    <div className="rounded-md border border-[var(--color-border)]/40 bg-[color-mix(in_oklab,var(--color-surface-raised)_40%,transparent)] p-4">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <span className="text-meta text-[var(--color-text-muted)]">
          {meta.longLabel}
        </span>
        {url ? (
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className="ml-auto text-meta text-[var(--color-highlight)] hover:underline"
          >
            {more ? "full notes ↗" : "source ↗"}
          </a>
        ) : null}
      </div>
      {lines.length > 0 ? (
        <ul className="list-disc space-y-1 pl-5 text-ui-sm text-[var(--color-text-muted)]">
          {lines.map((line, i) => (
            <li key={i} className="break-words">{line}</li>
          ))}
        </ul>
      ) : (
        <p className="break-words text-ui-sm text-[var(--color-text-muted)]">
          {event.title.slice(0, RELEASE_TITLE_CHARS)}
        </p>
      )}
      {more ? (
        <p className="mt-2 text-meta text-[var(--color-text-muted)]">
          {url ? "Shortened here. The full notes are at the source link." : "Shortened here."}
        </p>
      ) : null}
    </div>
  );
}
