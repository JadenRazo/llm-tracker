import { boardRow, type BoardRow } from "@/lib/lineup/board";
import type { ModelView } from "@/lib/lineup/view";
import { priceScale } from "@/lib/price-scale";
import { Lane, LaneAxis, LaneKey, share } from "./lanes";

const contextNote = ({ context, condition }: BoardRow) => `${context.state === "pending" ? `Context ${context.text.toLowerCase()}` : `${context.text} context`}${condition ? `, ${condition.charAt(0).toLowerCase()}${condition.slice(1)}` : ""}`;
/** What stands under a price: a doubt about it, or else when it applied, if that is not today, and the context window. */
const laneNote = (row: BoardRow) => (row.price.state === "kept" ? row.price.caveat : [row.price.caveat, contextNote(row)].filter(Boolean).join(" · "));

/** The price of each selected model: what you send and what it writes, on the shared price scale. */
export function PriceLanes({ models, asOf, current }: { models: readonly ModelView[]; asOf: string; current?: string }) {
  const rows = models.map((m) => boardRow(m, asOf)), scale = priceScale(rows);
  return (
    <div className="price-lanes">
      <LaneKey items={[["open", "What you send"], ["dot", "What the model writes"]]} />
      <ol className="lanes">
        {rows.map((row) => (
          <Lane key={row.id} model={row} quiet={!!current && row.id !== current} value={row.price.parts ? <span title={row.price.title}><small>{row.price.parts[0]} / </small>{row.price.parts[1].replace("From ", "")}</span> : <span className="lane-none">{row.price.text}</span>} note={laneNote(row)}>
            {scale.ticks.map((tick) => <i key={tick.price} className="lane-line" style={{ left: share(tick.at) }} />)}
            {row.rates && <><i className="lane-span" style={{ left: share(scale.at(row.rates.input)), width: share(scale.at(row.rates.output) - scale.at(row.rates.input)) }} /><i className="lane-dot is-open" style={{ left: share(scale.at(row.rates.input)) }} /><i className="lane-dot" style={{ left: share(scale.at(row.rates.output)) }} /></>}
          </Lane>
        ))}
      </ol>
      <LaneAxis ticks={scale.ticks.map((tick) => ({ at: tick.at, label: tick.price < 1 ? `$${tick.price.toFixed(2)}` : `$${tick.price}` }))} />
    </div>
  );
}
