import Link from "next/link";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { pageHref, pageNumbers, type PageSlice } from "@/lib/paging";

/** Newer, older and the pages between. Nothing when all of it is on one page. */
export function Pager({ path, slice: { page, pages }, what }: { path: string; slice: Pick<PageSlice, "page" | "pages">; what: string }) {
  if (pages === 1) return null;
  const go = (to: number, word: string, icon: "left" | "right") => {
    const inside = <>{icon === "left" && <ArrowLeft size={18} aria-hidden />}<span>{word}</span>{icon === "right" && <ArrowRight size={18} aria-hidden />}</>;
    // At either end the words keep their place, so that the numbers do not jump.
    return to < 1 || to > pages ? <span className="pager-step is-off" aria-hidden>{inside}</span> : <Link href={pageHref(path, to)} prefetch={false} rel={icon === "left" ? "prev" : "next"} className="pager-step">{inside}</Link>;
  };
  return (
    <nav className="pager" aria-label={`Pages of ${what}`}>
      {go(page - 1, "Newer", "left")}
      <ol>
        {pageNumbers(page, pages).map((n, i) => (
          <li key={n ?? `gap-${i}`} className={n !== null && n !== page && n !== 1 && n !== pages ? "is-near" : undefined}>
            {n === null ? <span aria-hidden>…</span> : <Link href={pageHref(path, n)} prefetch={false} aria-label={`Page ${n} of ${pages}`} aria-current={n === page ? "page" : undefined}>{n}</Link>}
          </li>
        ))}
      </ol>
      {go(page + 1, "Older", "right")}
    </nav>
  );
}
