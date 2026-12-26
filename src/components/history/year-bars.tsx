import type { CSSProperties } from "react";
import type { TimelineYear } from "@/lib/model-timeline";

/** How many models came out each year. Every bar leads to its year in the list below. */
export function YearBars({ years, style }: { years: TimelineYear[]; style?: CSSProperties }) {
  const most = Math.max(1, ...years.map((year) => year.count));
  return (
    <nav className="year-bars" aria-label="Models released per year" style={style}>
      <ol style={{ "--years": years.length } as CSSProperties}>
        {[...years].reverse().map(({ year, count, days }) => {
          const inside = <><span className="year-count">{count}</span><i aria-hidden style={{ "--share": count / most } as CSSProperties} /><span className="year-name">{year}</span></>;
          return <li key={year}>{days.length ? <a href={`#y-${year}`} aria-label={`${year}: ${count} ${count === 1 ? "model" : "models"}`}>{inside}</a> : <span className="year-none">{inside}</span>}</li>;
        })}
      </ol>
    </nav>
  );
}
