import type { GroupView, EntryView } from "@/lib/release-ladder";
import type { Provider } from "@/lib/providers";
import { getSource } from "@/components/sources";
import { RelativeTime } from "@/components/ui/relative-time";

/**
 * The release ladder: versions along a stem, one entry per source, the entries with notes first. It renders what
 * ladderView returns and nothing else from the database, so its size is the size ladderView budgeted. The data
 * attributes are read by the deploy smoke test: which provider's ladder this is, and how many entries a complete page
 * holds.
 */
export function ReleaseLadder({ provider, groups }: { provider: Provider; groups: GroupView[] }) {
  const entries = groups.reduce((n, g) => n + g.entries.length, 0);
  return (
    <ol className="release-list" data-release-ladder={provider} data-release-entries={entries}>
      {groups.map((group) => (
        <li key={group.version} className="release">
          <div className="release-version">
            <h2>{group.version.split("-")[0]}{group.version.includes("-") && <small>{group.version.slice(group.version.indexOf("-"))}</small>}</h2>
            {group.date ? <RelativeTime date={group.date} withAbsolute /> : <span className="release-undated">date not stated</span>}
          </div>
          <div className="release-notes">
            {[...group.entries].sort((a, b) => Number(b.lines.length > 0) - Number(a.lines.length > 0)).map((entry) => (
              <ReleaseEntry key={entry.id} entry={entry} version={group.version} />
            ))}
          </div>
        </li>
      ))}
    </ol>
  );
}

function ReleaseEntry({ entry, version }: { entry: EntryView; version: string }) {
  const meta = getSource(entry.source);
  // A title that only repeats the version says nothing beside its heading.
  const title = entry.title.replace(/^v/i, "") === version ? "" : entry.title;
  return (
    <div data-release-entry={entry.source} className="release-entry">
      <p className="release-source">
        {meta.longLabel}
        {entry.url ? (
          <a href={entry.url} target="_blank" rel="noopener noreferrer">
            {entry.more ? "full notes" : "source"}
            <span className="sr-only">
              {" "}for v{version}, {meta.longLabel}, opens in a new tab
            </span>
            <span aria-hidden="true"> ↗</span>
          </a>
        ) : null}
      </p>
      {entry.sameAs ? (
        <p>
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
        <ul>
          {entry.lines.map((line, i) => (
            <li key={i} className="break-words">{line}</li>
          ))}
        </ul>
      ) : entry.sameAs || !title ? null : (
        <p className="break-words">{title}</p>
      )}
      {entry.more ? (
        <p className="release-cut">
          {entry.url ? "Shortened here. The link above has the full notes." : "Shortened here."}
        </p>
      ) : null}
    </div>
  );
}
