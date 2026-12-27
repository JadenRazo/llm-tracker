import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { getProviderStyle } from "@/lib/provider-meta";
import { effortLabel, formatInterval, formatScore, harnessLabel, settingLabel, type BenchmarkCell, type BenchmarkComparisonRow, type ComparedModel, type ModelResult } from "@/lib/benchmarks/compare";
import type { BenchmarkDefinition } from "@/lib/benchmarks/registry";
import { laneScale, type LaneScale } from "@/lib/benchmarks/scale";
import "./lanes.css";

export const share = (at: number) => `${(at * 100).toFixed(2)}%`;
const conditions = (result: ModelResult) => [effortLabel(result.effort), harnessLabel(result.harness)].filter(Boolean).join(" · ");
const Out = ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}<ArrowUpRight size={13} aria-hidden /></a>;

/** One model on a shared scale: its name, a drawing and the exact value. */
export function Lane({ model, children, value, note, lead, quiet }: { model: ComparedModel; children?: ReactNode; value: ReactNode; note?: ReactNode; lead?: boolean; quiet?: boolean }) {
  return (
    <li className={`lane${lead ? " is-lead" : ""}${quiet ? " is-quiet" : ""}`} style={getProviderStyle(model.provider)}>
      <Link href={`/models/${model.id}`} prefetch={false} className="lane-name">{model.name}</Link>
      <span className="lane-track" aria-hidden="true">{children}</span>
      <span className="lane-value">{value}{lead && <em>Leads</em>}{note && <span className="lane-note">{note}</span>}</span>
    </li>
  );
}
export function LaneAxis({ ticks }: { ticks: LaneScale["ticks"] }) {
  return <p className="lane-axis" aria-hidden="true"><span>{ticks.map((tick) => <i key={tick.label} className={tick.at < .02 ? "is-first" : tick.at > .98 ? "is-last" : undefined} style={{ left: share(tick.at) }}>{tick.label}</i>)}</span></p>;
}

const MARKS = { dot: "lane-dot", open: "lane-dot is-open", small: "lane-other", ring: "lane-other is-ring", line: "lane-span", peer: "lane-other is-peer", sent: "lane-bar is-sent", written: "lane-bar is-written" };
/** What each mark means, drawn with the marks themselves. */
export function LaneKey({ items }: { items: readonly (readonly [keyof typeof MARKS, string])[] }) {
  return <ul className="lane-key">{items.map(([mark, text]) => <li key={mark}><span aria-hidden="true"><i className={MARKS[mark]} /></span>{text}</li>)}</ul>;
}
/** A run in another test setup than the result it stands beside: its score can't be compared. */
export const otherSetup = (cell: BenchmarkCell, result: ModelResult) => !!cell.primary && result.harness !== cell.primary.harness;

export function Marks({ cell, scale }: { cell: BenchmarkCell; scale: LaneScale }) {
  const { primary, others } = cell;
  return (
    <>
      {scale.ticks.map((tick) => <i key={tick.label} className="lane-line" style={{ left: share(tick.at) }} />)}
      {others.map((result, i) => <i key={i} className={`lane-other${otherSetup(cell, result) ? " is-ring" : ""}`} style={{ left: share(scale.at(result.score)) }} />)}
      {primary && primary.low !== null && primary.high !== null && <i className="lane-span" style={{ left: share(scale.at(primary.low)), width: share(scale.at(primary.high) - scale.at(primary.low)) }} />}
      {primary && <i className="lane-dot" style={{ left: share(scale.at(primary.score)) }} />}
    </>
  );
}

export function About({ spec, models, cells }: { spec: BenchmarkDefinition; models: readonly ComparedModel[]; cells: BenchmarkCell[] }) {
  const more = models.flatMap((model, i) => (cells[i].others.length || cells[i].primary?.url ? [{ model, cell: cells[i] }] : []));
  return (
    <details className="bench-about">
      <summary>How it was tested, and every setting</summary>
      <dl>
        <div><dt>Score</dt><dd>{spec.metric}, {spec.direction === "higher" ? "higher is better" : "lower is better"}</dd></div>
        <div><dt>Run by</dt><dd>{spec.evaluator}{spec.feed === "reported" ? "" : " (independent)"}</dd></div>
        {spec.uncertainty && <div><dt>Margin</dt><dd>{spec.uncertainty}</dd></div>}
        {more.map(({ model, cell }) => (
          <div key={model.id}><dt>{model.name}</dt><dd>
            {cell.primary && <p><b>{formatScore(cell.primary.score, spec.unit)}</b> {[conditions(cell.primary), formatInterval(cell.primary, spec.unit), cell.primary.note].filter(Boolean).join(" · ") || "Settings not stated"} {cell.primary.url && <Out href={cell.primary.url}>Source</Out>}</p>}
            {cell.others.map((result, i) => <p key={i}><b>{formatScore(result.score, spec.unit)}</b> {[conditions(result), result.note].filter(Boolean).join(" · ") || "Settings not stated"}</p>)}
          </dd></div>
        ))}
      </dl>
      <p className="bench-links"><Out href={spec.methodologyUrl}>Method</Out><Out href={spec.sourceUrl}>Published results</Out></p>
    </details>
  );
}

/**
 * Every benchmark as one row: what it measures, then the selected models on one scale.
 * `untested` holds models without a result in any of these rows. The page says that once.
 */
export function BenchmarkLanes({ models, rows, untested }: { models: readonly ComparedModel[]; rows: readonly BenchmarkComparisonRow[]; untested?: ReadonlySet<string> }) {
  return (
    <div className="bench-list">
      {rows.map(({ benchmark: spec, cells, leader, verdict }) => {
        const scale = laneScale(spec, cells), any = cells.some((cell) => cell.primary);
        return (
          <section key={spec.key} className="bench" aria-labelledby={`bench-${spec.key}`}>
            <div className="bench-what">
              <h3 id={`bench-${spec.key}`}>{spec.capability}</h3>
              <p className="bench-name">{spec.name} <span>{spec.version}</span></p>
              <p>{spec.measures}</p>
              {spec.saturated && <p className="bench-caution">{spec.saturated}</p>}
              {spec.caution && <p className="bench-caution"><strong>Known problems.</strong> {spec.caution.text} <Out href={spec.caution.url}>Read the review</Out></p>}
            </div>
            <div className="bench-scores">
              <ol className="lanes">
                {models.map((model, i) => {
                  if (untested?.has(model.id)) return null;
                  const { primary, reported } = cells[i], setting = primary && settingLabel(primary);
                  return <Lane key={model.id} model={model} lead={leader === i} value={primary ? formatScore(primary.score, spec.unit) : <span className="lane-none">{reported.length ? "No independent result" : "No result found"}</span>} note={setting}>{primary && <Marks cell={cells[i]} scale={scale} />}</Lane>;
                })}
              </ol>
              {any && <LaneAxis ticks={scale.ticks} />}
              {scale.cut && <p className="bench-cut">The scale is cut to the scores shown here. It does not start at zero.</p>}
              {cells.map((cell, i) => cell.reported.map((result, n) => <p key={`${models[i].id}-${n}`} className="bench-reported"><b>{models[i].name}: {formatScore(result.score, spec.unit)}</b> as reported by {result.by}, not ranked. {result.settings}. {result.url && <Out href={result.url}>{result.label}</Out>}</p>))}
              {models.length > 1 && !untested?.size && <p className={`bench-verdict${leader === null ? "" : " is-lead"}`}>{verdict}</p>}
              <About spec={spec} models={models} cells={cells} />
            </div>
          </section>
        );
      })}
    </div>
  );
}
