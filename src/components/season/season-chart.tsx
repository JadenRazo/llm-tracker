import type { CSSProperties } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { getProviderMeta, getProviderStyle } from "@/lib/provider-meta";
import { FIRST_YEAR } from "@/lib/model-timeline";
import { COMPACT, SEASON_DAYS, SPANS, WIDE, growsAt, seasonDays, seasonPlot, spanHref, type PlotSize, type Season, type SpanKey } from "@/lib/season";
import { SeasonTime } from "./season-time";
import { SpanName } from "./span-name";
import "./season.css";

const LEAF = "M0 0C2.5-4.6 9-5.6 14 0 9 2.6 3.4 2.8 0 0Z";
const LEAF_SIZE: Record<SpanKey, string> = { days: "", year: " scale(.8)", all: " scale(.62)" };
/** Where a mark stands on the ground, and when the growing stems reach it. */
const at = (t: number) => ({ "--at": t, "--when": growsAt(t) }) as CSSProperties;

const SPAN_NAMES: Record<SpanKey, string> = { days: `${SEASON_DAYS} days`, year: "1 year", all: `Since ${FIRST_YEAR}` };
/** What the height of a stem means. It is not the same in every span. */
const MEANING: Record<SpanKey, string> = {
  days: "A stem rises by one for every release of the lab’s coding tool. Rings are the models of today’s lineups.",
  year: "A stem rises by one for every model the lab released. Rings mark the first of a new number, and today’s flagships.",
  all: "A stem rises by one for every model the lab released. Rings mark the first of a new number, and today’s flagships.",
};

/** The time span is part of the address, so each choice is a link that works without JavaScript. */
export function SeasonSpans({ span }: { span: SpanKey }) {
  return (
    <nav className="season-spans" aria-label="Time span of the chart">
      {SPANS.map((key) => <Link key={key} href={spanHref(key)} scroll={false} prefetch={false} aria-current={key === span ? "true" : undefined}><SpanName>{SPAN_NAMES[key]}</SpanName></Link>)}
    </nav>
  );
}

/** One drawing. --t is the share of the season that has passed: the stems follow it, and so does every mark once it is set by hand. */
function Drawing({ season, size, name }: { season: Season; size: PlotSize; name: "wide" | "compact" }) {
  const plot = seasonPlot(season, size), box = `0 0 ${plot.width} ${plot.height}`, tools = season.span === "days";
  const share = (x: number) => `${(x / plot.width) * 100}%`;
  return (
    <div className={`season-plot is-${name}`} data-season-plot style={{ "--x0": share(plot.left), "--x1": share(plot.right), aspectRatio: `${plot.width} / ${plot.height}` } as CSSProperties}>
      <div className="season-stems">
        <svg viewBox={box} aria-hidden="true">
          {plot.stems.map((stem) => <path key={stem.provider} d={stem.path} style={getProviderStyle(stem.provider)} />)}
        </svg>
      </div>
      <svg viewBox={box} className="season-parts" aria-hidden="true">
        {plot.stems.map((stem) => (
          <g key={stem.provider} style={getProviderStyle(stem.provider)}>
            {stem.leaves.map((leaf, i) => <g key={i} transform={`translate(${leaf.x} ${leaf.y}) rotate(${leaf.turn})${LEAF_SIZE[season.span]}`}><path className="season-leaf" d={LEAF} style={at(leaf.at)} /></g>)}
            {stem.buds.map((bud) => (
              <g key={bud.id} transform={`translate(${bud.x} ${bud.y})`}>
                {bud.label && Math.abs(bud.label.y - bud.y) >= 26 && <path className="season-lead" d={`M0 ${bud.label.above ? -9 : 9}L${bud.label.x - bud.x > 30 ? 12 : bud.label.x - bud.x < -30 ? -12 : 0} ${bud.label.y - bud.y + (bud.label.above ? 9 : -10)}`} style={at(bud.at)} />}
                <circle className="season-bud" r={bud.flagship ? 6.5 : 4.5} style={at(bud.at)} />
              </g>
            ))}
          </g>
        ))}
        {plot.stems.flatMap((stem) => stem.buds).map((bud) => bud.label && <text key={bud.id} className={bud.flagship ? "is-flagship" : undefined} x={bud.label.x} y={bud.label.y + 4} style={at(bud.at)}>{bud.name}</text>)}
      </svg>
      <ul className="season-ends">
        {plot.stems.map((stem) => (
          <li key={stem.provider} style={{ ...getProviderStyle(stem.provider), top: `${(stem.labelY / plot.height) * 100}%` }}>
            <Link href={tools ? `/${stem.provider}/releases` : `/history?lab=${stem.provider}`} prefetch={tools ? undefined : false}>
              <span className="season-tool"><span className="provider-dot" aria-hidden />{name === "wide" ? stem.label : getProviderMeta(stem.provider).label}</span>
              <span className="season-count"><b data-season-count={stem.provider}>{stem.count}</b>{tools ? " releases" : " models"}</span>
            </Link>
          </li>
        ))}
      </ul>
      <ol className="season-months" aria-hidden="true">{plot.ticks.map((tick) => <li key={tick.label} className={tick.x - plot.left < 4 ? "is-first" : undefined} style={{ left: share(tick.x) }}>{tick.label}</li>)}</ol>
    </div>
  );
}

export function SeasonChart({ season }: { season: Season }) {
  const steps = season.labs.reduce((sum, lab) => sum + lab.steps.length, 0), rings = season.labs.reduce((sum, lab) => sum + lab.rings.length, 0);
  // The rings are models of today's lineups. The labs may have released others in the same days, so the sentence says which.
  const rest = season.span === "days" ? `${steps} stable releases in ${SEASON_DAYS} days, and ${rings} of today’s ${season.lineup ?? rings} models.` : `${steps} models ${season.span === "year" ? "in one year" : `since ${FIRST_YEAR}`}.`;
  return (
    // A new span is a new drawing: it grows again from its own start.
    <figure key={season.span} className={`season is-${season.span}`} data-season style={{ "--days": season.days } as CSSProperties}>
      <Drawing season={season} size={WIDE} name="wide" />
      <Drawing season={season} size={COMPACT} name="compact" />
      <SeasonTime season={seasonDays(season)} rest={rest} />
      <figcaption><p>{MEANING[season.span]}</p><Link href="/history" prefetch={false}>Every model by date, as a list <ArrowRight size={16} aria-hidden /></Link></figcaption>
    </figure>
  );
}
