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
import { compareHref } from "@/lib/benchmarks/selection";
import { withRecordedEnd } from "@/lib/model-history";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Compare AI models on benchmarks", description: "Pick any tracked Claude, OpenAI or Gemini models and compare independent benchmark results side by side, with versions, settings and sources.", alternates: { canonical: "/compare" }, openGraph: { title: "Compare AI models on benchmarks", description: "Independent benchmark results for any tracked Claude, OpenAI and Gemini models, with versions, settings and sources.", url: "/compare" } };

export default async function ComparePage({ searchParams }: { searchParams: Promise<{ models?: string | string[] }> }) {
  const params = await searchParams;
  // A repeated parameter (?models=a&models=b) is read as one list, not dropped.
  const raw = Array.isArray(params.models) ? params.models.join(",") : params.models;
  const view = await loadComparison(raw);
  const { selected, table, benchmarks, flagships, lineup } = view;
  const asOf = new Date().toISOString().slice(0, 10);
  // Profiles for the selected models: lineup models from the shared read, and a
  // model its provider no longer lists from its own stored profile.
  const looked = await Promise.all(selected.map(async (s) => {
    const listed = view.listed.find((m) => m.id === s.id);
    if (listed) return listed;
    const data = await getProfile(s.id);
    return data && data !== "missing" ? withRecordedEnd(profileView(data, asOf), asOf) : null;
  }));
  const profiles = looked.filter((m): m is ModelView => !!m);
  const rows = comparisonRows(profiles);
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
      <ModelPicker options={view.options} selected={selected.map((m) => m.id)} defaultCount={view.defaultCount} />
      <p className="benchmark-presets"><span>Quick comparisons:</span>{presets.map((preset) => <Link key={preset.href} href={preset.href}>{preset.label}</Link>)}</p>

      {profiles.length > 0 && <section className="benchmark-section" aria-labelledby="prices-heading">
        <div className="compare-section-head"><h2 id="prices-heading">What they cost</h2><p>Per 1M tokens, at the standard price each lab states.</p></div>
        <PriceLanes models={profiles} asOf={asOf} />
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
            {untested.length > 0 && <p className="bench-untested">Nobody has published independent results for <b>{untested.map((m) => m.name).join(" or ")}</b> on these benchmarks yet{tested ? ", so no leader is named" : ""}.</p>}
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
        {lineup === null && profiles.length < 2 ? <p role="status" className="comparison-explainer">Specifications and prices are temporarily unavailable. This is a problem on our side.</p>
          : profiles.length >= 2 ? <SpecComparison models={profiles} rows={rows} differing={differingRows(rows)} />
          : <p className="comparison-explainer">The tracker reads specifications and prices for every model in each provider’s current lineup. {profiles.length === 1 ? `Of the models selected, only ${profiles[0].name} has a profile.` : selected.length ? "None of the selected models is in a provider’s current lineup." : ""} Open a model’s page for what the catalog records about it.</p>}
      </section>

      <BenchmarkMethod />
      {(flagships.length > 0 || profiles.length > 0) && <LineupSourceNote models={profiles.length ? profiles : flagships} />}
    </div>
  );
}
