import { RelativeTime } from "@/components/ui/relative-time";
import type { StalenessResult } from "@/lib/staleness";

interface ArticleHeaderProps {
  category?: string;
  readingTime: string;
  date?: string;
  title: string;
  summary?: string;
  staleness?: StalenessResult;
}

const DATE = new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });

/** What the article was checked against. Nothing is said when the author did not note it. */
function Checked({ result }: { result: StalenessResult }) {
  if (!result.verifiedAgainstCli) return null;
  const day = result.verifiedAt ? new Date(result.verifiedAt) : null;
  const on = day && !Number.isNaN(day.getTime()) ? ` on ${DATE.format(day)}` : "";
  if (result.status !== "stale") return <p className="article-checked">Checked{on} against the docs of Claude Code {result.verifiedAgainstCli}.</p>;
  return (
    <p className="article-checked is-old">
      <strong>This may be out of date.</strong> It was last checked against Claude Code {result.verifiedAgainstCli}{on}
      {result.reason !== "age" && result.currentCliVersion ? `, and the current version is ${result.currentCliVersion}` : ""}.
    </p>
  );
}

/** The head of a guide or tip: title, what it is about, and how far it can be trusted today. */
export function ArticleHeader({ category, readingTime, date, title, summary, staleness }: ArticleHeaderProps) {
  return (
    <header className="article-head">
      <h1>{title}</h1>
      {summary ? <p className="article-lead">{summary}</p> : null}
      <p className="article-meta">
        {category ? <span>{category}</span> : null}
        <span>{readingTime}</span>
        {staleness?.verifiedAt ? null : <RelativeTime date={date ?? null} />}
      </p>
      {staleness ? <Checked result={staleness} /> : null}
    </header>
  );
}
