import { freshnessNote, formatDay, type ModelView } from "@/lib/lineup/view";

/** When each shown model was checked, and whether any of its fields is not current. */
export function LineupSourceNote({ models }: { models: readonly ModelView[] }) {
  const degraded = models.some((m) => m.counts.kept || m.counts.pending);
  return <div className={`frontier-source-note${degraded ? " needs-review" : ""}`}>
    <p><strong>{degraded ? "Some values are not confirmed by the latest check" : "Checked against official sources"}</strong></p>
    {models.map((model) => <p key={model.id}>
      <strong>{model.name}</strong>{model.checkedAt && <> · checked <time dateTime={model.checkedAt}>{formatDay(model.checkedAt)}</time></>}<br />{freshnessNote(model)}
    </p>)}
    <p>Specifications and prices are read from each provider’s own documentation, one field at a time. A value that could not be confirmed is marked, with the date it was last verified. Task guidance follows documented capabilities, not benchmark scores. API limits and prices differ from chat subscriptions.</p>
  </div>;
}
