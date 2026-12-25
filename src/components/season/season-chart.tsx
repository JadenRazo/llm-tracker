import type { CSSProperties } from "react";
import Link from "next/link";
import { getProviderMeta, getProviderStyle } from "@/lib/provider-meta";
import { COMPACT, SEASON_DAYS, WIDE, seasonPlot, type PlotSize, type Season } from "@/lib/season";
import { SeasonTime } from "./season-time";
import "./season.css";

const LEAF = "M0 0C2.5-4.6 9-5.6 14 0 9 2.6 3.4 2.8 0 0Z";
const at = (t: number) => ({ "--at": t }) as CSSProperties;

/** One drawing. Its stems and leaves follow --t, the share of the season that has passed. */
function Drawing({ season, size, name }: { season: Season; size: PlotSize; name: "wide" | "compact" }) {
  const plot = seasonPlot(season, size), box = `0 0 ${plot.width} ${plot.height}`;
  const share = (x: number) => `${(x / plot.width) * 100}%`;
  return (
    <div className={`season-plot is-${name}`} style={{ "--x0": share(plot.left), "--x1": share(plot.right), aspectRatio: `${plot.width} / ${plot.height}` } as CSSProperties}>
      <div className="season-stems">
        <svg viewBox={box} aria-hidden="true">
          {plot.stems.map((stem) => <path key={stem.provider} d={stem.path} style={getProviderStyle(stem.provider)} />)}
        </svg>
      </div>
      <svg viewBox={box} className="season-parts" aria-hidden="true">
        {plot.stems.map((stem) => (
          <g key={stem.provider} style={getProviderStyle(stem.provider)}>
            {stem.leaves.map((leaf, i) => <g key={i} transform={`translate(${leaf.x} ${leaf.y}) rotate(${leaf.turn})`}><path className="season-leaf" d={LEAF} style={at(leaf.at)} /></g>)}
            {stem.buds.map((bud) => (
              <g key={bud.id} transform={`translate(${bud.x} ${bud.y})`}>
                {bud.label && Math.abs(bud.label.y - bud.y) >= 20 && <path className="season-lead" d={`M0 ${bud.label.above ? -9 : 9}L${bud.label.x - bud.x > 30 ? 12 : bud.label.x - bud.x < -30 ? -12 : 0} ${bud.label.y - bud.y + (bud.label.above ? 9 : -10)}`} style={at(bud.at)} />}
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
            <Link href={`/${stem.provider}/releases`}>
              <span className="season-tool"><span className="provider-dot" aria-hidden />{name === "wide" ? stem.tool : getProviderMeta(stem.provider).label}</span>
              <span className="season-count"><b data-season-count={stem.provider}>{stem.count}</b>{name === "wide" ? " releases" : ""}</span>
            </Link>
          </li>
        ))}
      </ul>
      <ol className="season-months" aria-hidden="true">{plot.months.map((month) => <li key={month.label} style={{ left: share(month.x) }}>{month.label}</li>)}</ol>
    </div>
  );
}

export function SeasonChart({ season }: { season: Season }) {
  const releases = season.labs.reduce((sum, lab) => sum + lab.releases.length, 0), launches = season.labs.reduce((sum, lab) => sum + lab.launches.length, 0);
  return (
    <figure className="season" data-season>
      <Drawing season={season} size={WIDE} name="wide" />
      <Drawing season={season} size={COMPACT} name="compact" />
      <SeasonTime season={season} rest={`${releases} stable releases and ${launches} new models in ${SEASON_DAYS} days.`} />
      <figcaption>Each leaf is a stable release of the lab’s coding tool, each ring a model of its current lineup. A stem rises by one for every release.</figcaption>
    </figure>
  );
}
