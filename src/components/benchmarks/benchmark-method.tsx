import { ATTRIBUTION, BENCHMARKS, EXCLUDED_BENCHMARKS } from "@/lib/benchmarks/registry";

/** Why these benchmarks, what was left out, and how to read the numbers. */
export function BenchmarkMethod() {
  return (
    <details className="page-fold">
      <summary>How these benchmarks were chosen <span>and how to read a score</span></summary>
      <div className="benchmark-method" id="method">
      <p>The default set is deliberately small. A benchmark is included when it measures something a reader can name, documents its method, covers current models from all three labs, still separates them, and publishes its results as data the tracker can refresh every two hours.</p>
      <ul>{BENCHMARKS.filter((b) => b.default).map((b) => <li key={b.key}><strong>{b.name}</strong> ({b.capability.toLowerCase()}). {b.rationale}</li>)}</ul>
      <h3>Reading a score</h3>
      <ul>
        <li><strong>One score per model.</strong> Where a model has been run at several reasoning-effort settings, the highest independent result in the benchmark’s standard harness is shown with its setting, and the others are listed beneath it.</li>
        <li><strong>A leader is named only when the data supports it.</strong> Every selected model needs an independent result on the same benchmark and harness, at the same recorded reasoning effort, and their confidence intervals must not overlap. The interval’s level (90% or 95%) and where it comes from is stated with each benchmark. A benchmark with no confidence interval never names a leader, so most rows do not.</li>
        <li><strong>Lab-reported scores are labelled and never ranked.</strong> The lab chose the settings and what to publish, so its number is shown next to the independent one, not in place of it.</li>
        <li><strong>A missing result is not a low score.</strong> It means the tracker found none under the model’s own name. Testers often use another name for a model or list its dated versions, and those are not merged in, because they may not be the same model.</li>
      </ul>
      <h3>Considered and left out</h3>
      <ul>{EXCLUDED_BENCHMARKS.map((b) => <li key={b.name}><strong>{b.name}.</strong> {b.reason}</li>)}</ul>
      <p className="benchmark-attribution">Data: <a href={ATTRIBUTION.epoch.url}>{ATTRIBUTION.epoch.text}</a>; <a href={ATTRIBUTION.arcprize.url}>{ATTRIBUTION.arcprize.text}</a>. Scores belong to their publishers; follow each source link to check a number.</p>
      </div>
    </details>
  );
}
