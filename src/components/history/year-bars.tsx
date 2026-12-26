import type { CSSProperties } from "react";
import type { TimelineYear } from "@/lib/model-timeline";
import { getProviderStyle } from "@/lib/provider-meta";
import { PROVIDERS } from "@/lib/providers";

/** How many models came out each year, one part for each lab. Every bar leads to its year in the list below. */
export function YearBars({ years, style }: { years: TimelineYear[]; style?: CSSProperties }) {
  const most = Math.max(1, ...years.map((year) => year.count));
  return (
    <nav className="year-bars" aria-label="Models released per year" style={style}>
      <ol style={{ "--years": years.length } as CSSProperties}>
        {[...years].reverse().map(({ year, count, days }) => {
          const own = days.flatMap((day) => day.models).filter((model) => !model.announced);
          const parts = PROVIDERS.map((provider) => ({ provider, n: own.filter((model) => model.provider === provider).length })).filter((part) => part.n > 0);
          const inside = <><span className="year-count">{count}</span><i aria-hidden style={{ "--share": count / most } as CSSProperties}>{parts.map(({ provider, n }) => <b key={provider} style={{ ...getProviderStyle(provider), flexGrow: n }} />)}</i><span className="year-name">{year}</span></>;
          return <li key={year}>{days.length ? <a href={`#y-${year}`} aria-label={`${year}: ${count} ${count === 1 ? "model" : "models"}`}>{inside}</a> : <span className="year-none">{inside}</span>}</li>;
        })}
      </ol>
    </nav>
  );
}
