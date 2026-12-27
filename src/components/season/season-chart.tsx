import type { CSSProperties } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { getProviderStyle } from "@/lib/provider-meta";
import { COMPACT, SEASON_DAYS, SPANS, WIDE, growsAt, seasonDays, seasonPlot, spanHref, valueOn, type Mark, type PlotSize, type Season, type SpanKey } from "@/lib/season";
import { SeasonTime } from "./season-time";
import { SpanName } from "./span-name";
import "./season.css";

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
const told = (mark: Mark) => [mark.name, `${Math.round(mark.score)}${mark.low !== null && mark.high !== null ? `, likely ${Math.round(mark.low)} to ${Math.round(mark.high)}` : ""}`, day.format(new Date(`${mark.on}T00:00:00Z`))].join("|");

/** One drawing. --t is the share of the season that has passed: the cover on the stems follows it, and so does every mark once it is set by hand. */
function Drawing({ season, size, name }: { season: Season; size: PlotSize; name: "wide" | "compact" }) {
  const plot = seasonPlot(season, size), box = `0 0 ${plot.width} ${plot.height}`, dot = season.span === "all" ? 3 : 4;
  const share = (x: number) => `${(x / plot.width) * 100}%`, top = (y: number) => `${(y / plot.height) * 100}%`;
  return (
    <div className={`season-plot is-${name}`} data-season-plot style={{ "--x0": share(plot.left), "--x1": share(plot.right), aspectRatio: `${plot.width} / ${plot.height}` } as CSSProperties}>
      <svg viewBox={box} className="season-stems" aria-hidden="true">
        {/* Where two labs are level one line covers the other: the lab with the newest best model lies on top, like its mark. */}
        {[...plot.stems].sort((a, b) => (a.best?.on ?? "").localeCompare(b.best?.on ?? "")).map((stem) => <path key={stem.provider} d={stem.path} style={getProviderStyle(stem.provider)} />)}
      </svg>
      <div className="season-ahead" aria-hidden="true"><div className="season-cover" /></div>
      <ol className="season-levels" aria-hidden="true">{plot.levels.map((level) => <li key={level.label} style={{ top: top(level.y) }}><span>{level.label}</span></li>)}</ol>
      <svg viewBox={box} className="season-parts" aria-hidden="true">
        {/* The newest lies on top: two labs can be a few days and less than a point apart. */}
        {plot.stems.flatMap((stem) => [...stem.others, ...stem.marks].map((mark) => ({ ...mark, provider: stem.provider }))).sort((a, b) => Number(a.best) - Number(b.best) || a.at - b.at).map((mark) => (
          <g key={`${mark.provider} ${mark.key}`} transform={`translate(${mark.x} ${mark.y})`} data-tip={told(mark)} data-day={valueOn(season, mark.on)} style={getProviderStyle(mark.provider)}>
            {mark.label?.leader && <path className="season-leader" d={mark.label.leader} style={at(mark.at)} />}
            <circle className={mark.best ? "season-bud is-best" : "season-bud"} r={mark.best ? 6 : dot} style={at(mark.at)} />
            <circle className="season-reach" r="11" />
          </g>
        ))}
        {plot.stems.flatMap((stem) => [...stem.marks, ...stem.others]).map((mark) => mark.label && <text key={mark.key} x={mark.label.x} y={mark.label.y + 4} textAnchor={mark.label.anchor} style={at(mark.at)}>{mark.label.text}</text>)}
      </svg>
      {name === "wide" && <ul className="season-ends">
        {plot.stems.map((stem) => (
          <li key={stem.provider} style={{ ...getProviderStyle(stem.provider), top: top(stem.labelY) }}>
            <Link href={`/history?lab=${stem.provider}`} prefetch={false}>
              <span className="season-tool"><span className="provider-dot" aria-hidden />{stem.label} <b data-season-score={stem.provider}>{stem.best ? Math.round(stem.best.score) : ""}</b></span>
              <span className="season-best" data-season-best={stem.provider}>{stem.best?.name}</span>
            </Link>
          </li>
        ))}
      </ul>}
      <p className="season-tip" aria-hidden="true" hidden><b /><span /><span /></p>
      <ol className="season-months" aria-hidden="true">{plot.ticks.map((tick) => <li key={tick.label} className={tick.x - plot.left < 4 ? "is-first" : undefined} style={{ left: share(tick.x) }}>{tick.label}</li>)}</ol>
    </div>
  );
}

export function SeasonChart({ season, note }: { season: Season; note: string | null }) {
  return (
    // A new span is a new drawing: it grows again from its own start.
    <figure key={season.span} className={`season is-${season.span}`} data-season style={{ "--days": season.days } as CSSProperties} aria-label="Performance of the best model of each lab over time">
      <p className="season-scale">Performance <span>higher is better</span></p>
      <Drawing season={season} size={WIDE} name="wide" />
      <Drawing season={season} size={COMPACT} name="compact" />
      <SeasonTime season={seasonDays(season)} />
      <figcaption>
        <p>Each line is the best model a lab has released. The dots beside it are {season.span === "days" ? "the others" : "the newest others"} it offers. Scores: <a href="https://epoch.ai/eci" target="_blank" rel="noopener noreferrer">Epoch Capabilities Index</a> of Epoch AI (CC BY 4.0). A few points apart is no clear lead.{note && <strong> {note}</strong>}</p>
        <Link href="/history" prefetch={false}>Every model by date <ArrowRight size={16} aria-hidden /></Link>
      </figcaption>
    </figure>
  );
}
