import { freshnessNote, formatDay, type ModelView } from "@/lib/lineup/view";

/** When each shown model was checked, and whether any of its fields is not current. `partial`: the page also shows models that are not checked, so this names the ones that are. */
export function LineupSourceNote({ models, partial }: { models: readonly ModelView[]; partial?: boolean }) {
  const degraded = models.some((m) => m.counts.kept || m.counts.pending);
  if (!degraded) {
    const day = models.map((m) => m.checkedAt).filter((at): at is string => !!at).sort()[0];
    return <p className="frontier-source-note"><strong>{partial ? `${models.map((m) => m.name).join(", ")}: checked` : "Checked"} against the official documents{day && <> on <time dateTime={day}>{formatDay(day)}</time></>}.</strong> {partial ? "These specifications and prices come" : "Every specification and price comes"} from the provider’s own documentation. API limits and prices differ from chat subscriptions.</p>;
  }
  return <div className="frontier-source-note needs-review">
    <p><strong>Some values are not confirmed by the latest check</strong></p>
    {models.map((model) => <p key={model.id}>
      <strong>{model.name}</strong>{model.checkedAt && <> · checked <time dateTime={model.checkedAt}>{formatDay(model.checkedAt)}</time></>}<br />{freshnessNote(model)}
    </p>)}
    <p>Specifications and prices are read from each provider’s own documentation, one field at a time. A value that could not be confirmed is marked, with the date it was last verified. Task guidance follows documented capabilities, not benchmark scores. API limits and prices differ from chat subscriptions.</p>
  </div>;
}
