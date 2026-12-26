import type { Metadata } from "next";
import Link from "next/link";
import { getProfile } from "@/lib/lineup/read";
import { comparisonRows, differingRows, formatDay, profileView, type ModelView } from "@/lib/lineup/view";
import { SpecComparison } from "@/components/lineup/model-comparison";
import { LineupSourceNote } from "@/components/lineup/source-note";
import { ModelPicker } from "@/components/benchmarks/model-picker";
import { BenchmarkLanes, LaneKey, otherSetup } from "@/components/benchmarks/lanes";
import { PriceLanes } from "@/components/benchmarks/price-lanes";
import { BenchmarkMethod } from "@/components/benchmarks/benchmark-method";
import { loadComparison } from "@/lib/benchmarks/view";
import { compareHref, distinctNames } from "@/lib/benchmarks/selection";
import { historyFor, recordedView, withRecordedEnd } from "@/lib/model-history";
import { readCatalogModel } from "@/lib/model-directory";
import { wordRange } from "@/lib/task-cost";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Compare AI models on benchmarks", description: "Pick any tracked Claude, OpenAI or Gemini models and compare independent benchmark results side by side, with versions, settings and sources.", alternates: { canonical: "/compare" }, openGraph: { title: "Compare AI models on benchmarks", description: "Independent benchmark results for any tracked Claude, OpenAI and Gemini models, with versions, settings and sources.", url: "/compare" } };

const either = new Intl.ListFormat("en-GB", { type: "disjunction" });

export default async function ComparePage({ searchParams }: { searchParams: Promise<{ models?: string | string[] }> }) {
  const params = await searchParams;
  // A repeated parameter (?models=a&models=b) is read as one list, not dropped.
  const raw = Array.isArray(params.models) ? params.models.join(",") : params.models;
  const view = await loadComparison(raw);
  const { selected, table, benchmarks, flagships, lineup } = view;
  const asOf = new Date().toISOString().slice(0, 10);
  // Lineup models come from the shared read, and a model its provider no longer
  // lists from its own stored profile. Any other model has what its page shows:
  // its catalog row and its recorded history. null: a read failed.
  const looked = await Promise.all(selected.map(async (s): Promise<{ model: ModelView; checked: boolean } | null> => {
    const listed = view.listed.find((m) => m.id === s.id);
    if (listed) return { model: listed, checked: true };
    const data = await getProfile(s.id);
    if (data && data !== "missing") return { model: withRecordedEnd(profileView(data, asOf), asOf), checked: true };
    const catalog = data && (await readCatalogModel(s.id));
    return catalog && !catalog.unavailable ? { model: recordedView(s, catalog.model, historyFor(s.id, s.provider), asOf), checked: false } : null;
  }));
  const shown = distinctNames(looked.flatMap((one) => (one ? [one.model] : []))), checked = new Set(looked.flatMap((one) => (one?.checked ? [one.model.id] : [])));
  const profiles = shown.filter((m) => checked.has(m.id)), recorded = shown.filter((m) => !checked.has(m.id)), unread = selected.filter((_, i) => !looked[i]);
  const rows = comparisonRows(shown);
  const refreshed = benchmarks.sources.map((s) => s.verifiedAt).filter((v): v is string => !!v).sort()[0];
  const degraded = benchmarks.sources.filter((s) => s.status !== "current");
  // Models without any result in the default set are named once instead of in every row.
  const untested = selected.filter((_, i) => table.defaults.every((row) => !row.cells[i].primary && !row.cells[i].reported.length));
  const tested = selected.length > untested.length, cells = table.defaults.flatMap((row) => row.cells);
  const presets = [
    ...(flagships.length ? [{ label: "Flagship of each lab", href: compareHref(flagships.map((m) => m.id)) }] : []),
    // Each flagship against the next model in its provider's own lineup order.
    ...(lineup ?? []).flatMap((p) => (p.flagship && p.others[0] ? [{ label: `${p.flagship.name} vs ${p.others[0].name}`, href: compareHref([p.flagship.id, p.others[0].id]) }] : [])),
  ];

  return (
    <div className="frontier-page compare-page">
      <header className="compare-head">
        <h1>Compare models.</h1>
        <p>Choose up to four, from any lab. Prices come from the labs, scores from independent testers. The address keeps your choice, so you can share it.</p>
      </header>

      {view.directoryUnavailable && <p role="status" className="frontier-source-note needs-review">The model catalog is temporarily unavailable, so only models in the current lineups can be chosen right now. This is a problem on our side.</p>}
      {view.unresolved.length > 0 && <p role="status" className="frontier-source-note needs-review">{view.directoryUnavailable ? "Could not be looked up" : "Not a tracked model"}: {view.unresolved.join(", ")}.</p>}
      <ModelPicker options={view.options} selected={selected.map((m) => m.id)} defaultCount={benchmarks.unavailable || !benchmarks.rows.length ? null : view.defaultCount} />
      <p className="benchmark-presets"><span>Quick comparisons:</span>{presets.map((preset) => <Link key={preset.href} href={preset.href}>{preset.label}</Link>)}</p>

      {selected.length > 0 && <section className="benchmark-section" aria-labelledby="prices-heading">
        <div className="compare-section-head"><h2 id="prices-heading">What they cost</h2><p>Dollars for 1 million tokens, {wordRange()} depending on the lab. These are the standard prices each lab states.</p></div>
        {unread.length > 0 && <p role="status" className="bench-untested">Prices and limits of <b>{unread.map((m) => m.name).join(" and ")}</b> could not be read just now. This is a problem on our side.</p>}
        {recorded.length > 0 && <p className="bench-untested">Not checked regularly: <b>{recorded.map((m) => m.name).join(", ")}</b>. The prices and limits shown for {recorded.length === 1 ? "it" : "them"} are the ones this tracker recorded. A model’s page on this site says when, and from which sources.</p>}
        {shown.length > 0 && <PriceLanes models={shown} asOf={asOf} />}
      </section>}

      <section className="benchmark-section" aria-labelledby="benchmarks-heading">
        <div className="compare-section-head"><h2 id="benchmarks-heading">How they score</h2><p>Results from independent testers. A leader is named only when every model was tested alike and the margins do not overlap.{refreshed && <> Checked <time dateTime={refreshed}>{formatDay(refreshed)}</time>.</>}</p></div>
        {benchmarks.unavailable ? (
          <div className="comparison-empty" role="status"><h3>Benchmark data is temporarily unavailable.</h3><p>The tracker could not read its benchmark results just now. This is a problem on our side, not a sign that no results exist. Please try again shortly.</p></div>
        ) : benchmarks.rows.length === 0 ? (
          <div className="comparison-empty" role="status"><h3>Benchmark results have not been collected yet.</h3><p>The first refresh has not completed. Results appear here after the next two-hourly run.</p></div>
        ) : selected.length === 0 ? (
          <div className="comparison-empty"><h3>Choose your first model.</h3><p>Add models above to see their published benchmark results side by side.</p></div>
        ) : (
          <>
            {degraded.length > 0 && <p role="status" className="frontier-source-note needs-review">Some results may be out of date: the latest refresh of {degraded.map((s) => (s.source === "benchmarks_epoch" ? "Epoch AI’s data" : "ARC Prize’s data")).join(" and ")} did not complete. {degraded.some((s) => s.rowCount > 0) ? "Showing the last accepted results." : "No results from it have been accepted yet."}</p>}
            {untested.length > 0 && <p className="bench-untested">No independent result found for <b>{either.format(untested.map((m) => m.name))}</b> on these benchmarks{tested ? ", so no leader is named" : ""}. Testers often use another name for a model or list its dated versions, and those are not merged in here.</p>}
            {tested && <>
              <LaneKey items={[["dot", "Best published result"], ["line", "Published margin"], ...(cells.some((c) => c.others.some((o) => !otherSetup(c, o))) ? [["small", "Same model, other settings"] as const] : []), ...(cells.some((c) => c.others.some((o) => otherSetup(c, o))) ? [["ring", "Another test setup, not comparable"] as const] : [])]} />
              <BenchmarkLanes models={selected} rows={table.defaults} untested={new Set(untested.map((m) => m.id))} />
            </>}
            {table.more.length > 0 && (
              <details className="page-fold">
                <summary>More results for these models <span>{table.more.length} {table.more.length === 1 ? "benchmark" : "benchmarks"}, some reported by the labs</span></summary>
                <p className="comparison-explainer">Not part of the default set: saturated, sparsely covered, or reported only by the lab that built the model. The reason is given with each.</p>
                <BenchmarkLanes models={selected} rows={table.more} />
              </details>
            )}
          </>
        )}
      </section>

      <section className="benchmark-section" aria-labelledby="specs-heading">
        <div className="compare-section-head"><h2 id="specs-heading">Every specification</h2></div>
        {shown.length >= 2 ? <SpecComparison models={shown} rows={rows} differing={differingRows(rows)} partial={recorded.length > 0} />
          : unread.length || (lineup === null && !shown.length) ? <p role="status" className="comparison-explainer">Specifications are temporarily unavailable. This is a problem on our side.</p>
          : <p className="comparison-explainer">Choose {shown.length ? "another model" : "two models"} to see every specification side by side. A model’s page on this site shows its own.</p>}
      </section>

      <BenchmarkMethod />
      {(profiles.length > 0 || (flagships.length > 0 && !recorded.length)) && <LineupSourceNote models={profiles.length ? profiles : flagships} partial={recorded.length > 0} />}
    </div>
  );
}
