import Link from "next/link";
import { ArrowRight } from "lucide-react";
import type { Provider } from "@/lib/providers";
import { comparison, formatScore, settingLabel, type BenchmarkComparisonRow, type ComparedModel } from "@/lib/benchmarks/compare";
import { laneScale } from "@/lib/benchmarks/scale";
import { compareHref } from "@/lib/benchmarks/selection";
import { getTrackedModels } from "@/lib/benchmarks/view";
import { getProviderStyle } from "@/lib/provider-meta";
import { About, LaneAxis, LaneKey, Marks, share } from "./lanes";

type Model = { id: string; name: string; provider: Provider };

/** One benchmark: this model on the scale, with the other current models behind it as grey dots. */
function Score({ model, peers, row }: { model: Model; peers: readonly ComparedModel[]; row: BenchmarkComparisonRow }) {
  const { benchmark: spec, cells: [cell, ...rest] } = row, { primary } = cell;
  // Only results from the same test setup may stand on one scale.
  const others = rest.flatMap(({ primary: other }, i) => (primary && other && other.harness === primary.harness ? [{ name: peers[i].name, result: other }] : []));
  const scale = laneScale(spec, [cell, ...others.map(({ result }) => ({ primary: { ...result, low: null, high: null }, others: [], reported: [] }))]);
  return (
    <li className="score" style={getProviderStyle(model.provider)}>
      <div className="score-what"><h3>{spec.capability}</h3><p>{spec.name} <span>{spec.version}</span></p></div>
      <div className="score-draw">
        {primary && <><span className="lane-track" aria-hidden="true">
          {others.map(({ name, result }) => <i key={name} className="lane-other is-peer" title={`${name}: ${formatScore(result.score, spec.unit)}`} style={{ left: share(scale.at(result.score)) }} />)}
          <Marks cell={{ ...cell, others: [] }} scale={scale} />
        </span><LaneAxis ticks={scale.ticks} /></>}
        {cell.reported.map((result, i) => <p key={i} className="bench-reported"><b>{formatScore(result.score, spec.unit)}</b> as reported by {result.by}, not checked by others. {result.settings}.</p>)}
        {spec.caution && <p className="bench-reported"><b>Known problems.</b> {spec.caution.text} <a href={spec.caution.url}>Read the review</a></p>}
        {spec.saturated && <p className="bench-reported">{spec.saturated}</p>}
        <About spec={spec} models={[model]} cells={[cell]} />
      </div>
      <p className="lane-value">{primary ? formatScore(primary.score, spec.unit) : <span className="lane-none">No independent result</span>}{primary && settingLabel(primary) && <span className="lane-note">{settingLabel(primary)}</span>}</p>
    </li>
  );
}

/** One model's published results, and the comparisons a reader is likely to want next. */
export async function ModelBenchmarks({ model }: { model: Model }) {
  const tracked = await getTrackedModels();
  const peers = tracked.listed.filter((m) => m.id !== model.id);
  const table = comparison([model, ...peers], tracked.byModel);
  const has = (row: BenchmarkComparisonRow) => !!row.cells[0].primary || row.cells[0].reported.length > 0;
  const rows = table.defaults.filter(has), more = table.more.filter(has);
  // Neighbours in the provider's own lineup order, and the other labs' flagships.
  const siblings = tracked.listed.some((m) => m.id === model.id) ? peers.filter((m) => m.provider === model.provider).slice(0, 2) : [];
  const otherLabs = tracked.flagships.filter((pick) => pick.provider !== model.provider && pick.id !== model.id);
  const links = [
    ...siblings.map((sibling) => ({ label: sibling.name, href: compareHref([model.id, sibling.id]) })),
    ...(otherLabs.length ? [{ label: otherLabs.map((m) => m.name).join(" and "), href: compareHref([model.id, ...otherLabs.map((m) => m.id)]) }] : []),
    { label: "Any other model", href: compareHref([model.id]) },
  ];
  const list = (of: BenchmarkComparisonRow[]) => <ol className="scores">{of.map((row) => <Score key={row.benchmark.key} model={model} peers={peers} row={row} />)}</ol>;
  return (
    <>
      <section className="model-part is-wide" aria-labelledby="benchmarks-heading">
        <h2 id="benchmarks-heading">How it scores</h2>
        {tracked.benchmarks.unavailable ? <p role="status">Benchmark data is temporarily unavailable. This is a problem on our side, not a sign that no results exist.</p>
          : tracked.benchmarks.rows.length === 0 ? <p role="status">Benchmark results have not been collected yet. They appear here after the next two-hourly refresh.</p>
          : !rows.length && !more.length && tracked.directoryUnavailable ? <p role="status">The model catalog is temporarily unavailable, so results could not be matched to {model.name}. This is a problem on our side, not a sign that no results exist.</p>
          : !rows.length && !more.length ? <p>No result found for {model.name} on the benchmarks the tracker follows. Testers often use another name for a model or list its dated versions, and those are not merged in here.{tracked.listed.some((m) => m.id === model.id) && " New models are often evaluated days or weeks after launch."}</p>
          : <>
            <p>The best independent result on each benchmark, with the setting it was reached at. {/* A full page load: only then does the browser open the fold that holds the answer. */}
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
            <a href="/compare#method">How these benchmarks were chosen</a></p>
            <LaneKey items={[["dot", model.name], ["line", "Published margin"], ["peer", "The other current models"]]} />
            {list(rows)}
            {more.length > 0 && <details className="page-fold" open={!rows.length || undefined}><summary>More results <span>{more.length} {more.length === 1 ? "benchmark" : "benchmarks"} with less weight, and why</span></summary>{list(more)}</details>}
          </>}
      </section>
      <section className="model-part" aria-labelledby="compare-heading">
        <div><h2 id="compare-heading">Compare it</h2><p>Prices, scores and limits side by side.</p></div>
        <ul className="model-links">{links.map((link) => <li key={link.href}><Link href={link.href} prefetch={false}><span className="sr-only">Compare {model.name} with </span>{link.label}<ArrowRight size={18} aria-hidden /></Link></li>)}</ul>
      </section>
    </>
  );
}
