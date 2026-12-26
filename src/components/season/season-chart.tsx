import type { CSSProperties } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { getProviderStyle } from "@/lib/provider-meta";
import { COMPACT, SEASON_DAYS, SPANS, WIDE, calledIn, growsAt, seasonDays, seasonPlot, spanHref, type Mark, type PlotSize, type Season, type SpanKey } from "@/lib/season";
import { SeasonTime } from "./season-time";
import { SpanName } from "./span-name";
import "./season.css";

const LEAF = "M0 0C2.5-4.6 9-5.6 14 0 9 2.6 3.4 2.8 0 0Z";
/** Where a mark stands on the ground, and when the growing stems reach it. */
const at = (t: number) => ({ "--at": t, "--when": growsAt(t) }) as CSSProperties;
const day = new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });

/** The scores begin with GPT-4. */
const SPAN_NAMES: Record<SpanKey, string> = { days: `${SEASON_DAYS} days`, year: "1 year", all: "Since 2023" };

/** The time span is part of the address, so each choice is a link that works without JavaScript. */
export function SeasonSpans({ span }: { span: SpanKey }) {
  return (
    <nav className="season-spans" aria-label="Time span of the chart">
      {SPANS.map((key) => <Link key={key} href={spanHref(key)} scroll={false} prefetch={false} aria-current={key === span ? "true" : undefined}><SpanName>{SPAN_NAMES[key]}</SpanName></Link>)}
    </nav>
  );
}

/** What a pointer resting on a mark is told. */
const told = (mark: Mark) => [mark.name, `${Math.round(mark.score)}${mark.low !== null && mark.high !== null ? `, likely ${Math.round(mark.low)} to ${Math.round(mark.high)}` : ""}`, `${mark.kind === "announced" ? "Announced " : ""}${day.format(new Date(`${mark.on}T00:00:00Z`))}`].join("|");

/** One drawing. --t is the share of the season that has passed: the stems follow it, and so does every mark once it is set by hand. */
function Drawing({ season, size, name }: { season: Season; size: PlotSize; name: "wide" | "compact" }) {
  const plot = seasonPlot(season, size), box = `0 0 ${plot.width} ${plot.height}`, marks = plot.stems.flatMap((stem) => stem.marks);
  const share = (x: number) => `${(x / plot.width) * 100}%`, top = (y: number) => `${(y / plot.height) * 100}%`;
  return (
    <div className={`season-plot is-${name}`} data-season-plot style={{ "--x0": share(plot.left), "--x1": share(plot.right), aspectRatio: `${plot.width} / ${plot.height}` } as CSSProperties}>
      <ol className="season-levels" aria-hidden="true">{plot.levels.map((level) => <li key={level.label} style={{ top: top(level.y) }}><span>{level.label}</span></li>)}</ol>
      <div className="season-stems">
        <svg viewBox={box} aria-hidden="true">
          {plot.stems.map((stem) => <path key={stem.provider} d={stem.path} style={getProviderStyle(stem.provider)} />)}
        </svg>
      </div>
      <svg viewBox={box} className="season-parts" aria-hidden="true">
        {plot.stems.map((stem) => (
          <g key={stem.provider} style={getProviderStyle(stem.provider)}>
            {stem.marks.map((mark) => (
              <g key={mark.key} transform={`translate(${mark.x} ${mark.y})`} data-tip={told(mark)}>
                {mark.label && Math.abs(mark.label.y - mark.y) >= 26 && <path className="season-lead" d={`M0 ${mark.label.above ? -8 : 8}L${mark.label.x - mark.x > 30 ? 12 : mark.label.x - mark.x < -30 ? -12 : 0} ${mark.label.y - mark.y + (mark.label.above ? 9 : -10)}`} style={at(mark.at)} />}
                {mark.kind === "leaf"
                  ? <g transform={`rotate(${mark.turn}) translate(-7 0)`}><path className="season-leaf" d={LEAF} style={at(mark.at)} /></g>
                  : <circle className={mark.kind === "announced" ? "season-bud is-announced" : "season-bud"} r={mark.best ? 6.5 : 4.5} style={at(mark.at)} />}
                <circle className="season-reach" r="11" />
              </g>
            ))}
          </g>
        ))}
        {marks.map((mark) => mark.label && <text key={mark.key} x={mark.label.x} y={mark.label.y + 4} style={at(mark.at)}>{calledIn(mark)}</text>)}
      </svg>
      <ul className="season-ends">
        {plot.stems.map((stem) => (
          <li key={stem.provider} style={{ ...getProviderStyle(stem.provider), top: top(stem.labelY) }}>
            <Link href={`/history?lab=${stem.provider}`} prefetch={false}>
              <span className="season-tool"><span className="provider-dot" aria-hidden />{stem.label} <b data-season-score={stem.provider}>{stem.best ? Math.round(stem.best.score) : ""}</b></span>
              <span className="season-best" data-season-best={stem.provider}>{stem.best?.name}</span>
            </Link>
          </li>
        ))}
      </ul>
      <p className="season-tip" aria-hidden="true" hidden><b /><span /><span /></p>
      <ol className="season-months" aria-hidden="true">{plot.ticks.map((tick) => <li key={tick.label} className={tick.x - plot.left < 4 ? "is-first" : undefined} style={{ left: share(tick.x) }}>{tick.label}</li>)}</ol>
    </div>
  );
}

export function SeasonChart({ season }: { season: Season }) {
  return (
    // A new span is a new drawing: it grows again from its own start.
    <figure key={season.span} className={`season is-${season.span}`} data-season style={{ "--days": season.days } as CSSProperties} aria-label="Performance of every measured model, by release day">
      <p className="season-scale">Performance <span>higher is better</span></p>
      <Drawing season={season} size={WIDE} name="wide" />
      <Drawing season={season} size={COMPACT} name="compact" />
      <SeasonTime season={seasonDays(season)} />
      <figcaption>
        <p>One score made from many tests: the <a href="https://epoch.ai/eci" target="_blank" rel="noopener noreferrer">Epoch Capabilities Index</a> by Epoch AI (CC BY 4.0). A line follows the best model a lab had by then, and leaves are its other models. Scores are estimates, so a few points apart is no clear lead.{season.below > 0 && ` ${season.below === 1 ? "One small model" : `${season.below} small models`} under ${season.floor} ${season.below === 1 ? "is" : "are"} not drawn.`}</p>
        <Link href="/history" prefetch={false}>Every model by date, as a list <ArrowRight size={16} aria-hidden /></Link>
      </figcaption>
    </figure>
  );
}
