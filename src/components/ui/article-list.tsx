import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { RelativeTime } from "@/components/ui/relative-time";

interface Article { slug: string; readingTime: string; frontmatter: { title: string; summary?: string; category?: string; date?: string; verifiedAt?: string } }

/** Guides and tips as rows: what it is about first, how long it takes beside it. */
export function ArticleList({ base, articles }: { base: string; articles: readonly Article[] }) {
  return (
    <ul className="article-list">
      {articles.map(({ slug, readingTime, frontmatter: { title, summary, category, date, verifiedAt } }) => (
        <li key={slug}>
          <Link href={`${base}/${slug}`}>
            <h2>{title}</h2>
            {summary ? <p>{summary}</p> : null}
            <p className="article-meta">{category ? <span>{category}</span> : null}<span>{readingTime}</span>{verifiedAt ? <span>Checked <RelativeTime date={verifiedAt} /></span> : <RelativeTime date={date ?? null} />}</p>
            <ArrowRight size={20} aria-hidden />
          </Link>
        </li>
      ))}
    </ul>
  );
}
