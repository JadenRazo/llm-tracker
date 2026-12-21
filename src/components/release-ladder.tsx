import type { GroupView, EntryView } from "@/lib/release-ladder";
import type { Provider } from "@/lib/providers";
import { getSource } from "@/components/sources";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { RelativeTime } from "@/components/ui/relative-time";

/**
 * The release ladder: one card per version, one entry per source. It renders what ladderView returns and nothing
 * else from the database, so its size is the size ladderView budgeted. The data attributes are read by the deploy
 * smoke test: which provider's ladder this is, and how many entries a complete page holds.
 */
export function ReleaseLadder({ provider, groups }: { provider: Provider; groups: GroupView[] }) {
  const entries = groups.reduce((n, g) => n + g.entries.length, 0);
  return (
    <ol className="space-y-6 animate-in" data-release-ladder={provider} data-release-entries={entries}>
      {groups.map((group) => (
        <li key={group.version}>
          <Card variant="raised">
            <div className="flex flex-col gap-5 md:flex-row md:gap-6">
              <div className="hidden w-[140px] shrink-0 md:block">
                <h2 className="break-all text-display-lg font-mono text-[var(--color-text-primary)]">
                  v{group.version}
                </h2>
                <RelativeTime
                  date={group.date}
                  withAbsolute
                  className="mt-1 block"
                />
              </div>

              <div className="min-w-0 flex-1">
                <div className="mb-4 flex flex-wrap items-center gap-2 md:hidden">
                  <h2 className="break-all text-display-md font-mono text-[var(--color-text-primary)]">
                    v{group.version}
                  </h2>
                  <RelativeTime date={group.date} withAbsolute />
                </div>

                <div className="mb-4 flex flex-wrap gap-1.5">
                  {group.sources.map((src) => (
                    <Badge key={src} variant="source" sourceKey={src}>
                      {getSource(src).label}
                    </Badge>
                  ))}
                </div>

                <div className="space-y-4">
                  {group.entries.map((entry) => (
                    <ReleaseEntry key={entry.id} entry={entry} version={group.version} />
                  ))}
                </div>
              </div>
            </div>
          </Card>
        </li>
      ))}
    </ol>
  );
}

function ReleaseEntry({ entry, version }: { entry: EntryView; version: string }) {
  const meta = getSource(entry.source);
  return (
    <div
      data-release-entry={entry.source}
      className="rounded-md border border-[var(--color-border)]/40 bg-[color-mix(in_oklab,var(--color-surface-raised)_40%,transparent)] p-4"
    >
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <span className="text-meta text-[var(--color-text-muted)]">
          {meta.longLabel}
        </span>
        {entry.url ? (
          <a
            href={entry.url}
            target="_blank"
            rel="noopener noreferrer"
            className="ml-auto text-meta text-[var(--color-highlight)] hover:underline"
          >
            {entry.more ? "full notes" : "source"}
            <span className="sr-only">
              {" "}for v{version}, {meta.longLabel}, opens in a new tab
            </span>
            <span aria-hidden="true"> ↗</span>
          </a>
        ) : null}
      </div>
      {entry.sameAs ? (
        <p className="text-ui-sm text-[var(--color-text-muted)]">
          {/* "Shown under" is said only when every line read from these notes is on the page, here or there. Otherwise only
              what the comparison found: these lines are among the other entry's, which may hold more. */}
          {entry.sameHidden ? "These notes are among the notes from " : "These notes are shown under "}
          {getSource(entry.sameAs).longLabel}
          {entry.apart === 0
            ? "."
            : entry.lines.length === entry.apart
              ? ", apart from:"
              : `, apart from ${entry.apart} ${entry.apart === 1 ? "line" : "lines"}.`}
        </p>
      ) : null}
      {entry.lines.length > 0 ? (
        <ul className="list-disc space-y-1 pl-5 text-ui-sm text-[var(--color-text-muted)]">
          {entry.lines.map((line, i) => (
            <li key={i} className="break-words">{line}</li>
          ))}
        </ul>
      ) : entry.sameAs ? null : (
        <p className="break-words text-ui-sm text-[var(--color-text-muted)]">
          {entry.title}
        </p>
      )}
      {entry.more ? (
        <p className="mt-2 text-meta text-[var(--color-text-muted)]">
          {entry.url ? "Shortened here. The link above has the full notes." : "Shortened here."}
        </p>
      ) : null}
    </div>
  );
}
