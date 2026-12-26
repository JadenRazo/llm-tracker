import { boardRow, type BoardRow } from "@/lib/lineup/board";
import type { ModelView } from "@/lib/lineup/view";
import { priceScale } from "@/lib/price-scale";
import { Lane, LaneAxis, LaneKey, share } from "./lanes";

const contextNote = ({ context, condition }: BoardRow) => `${context.state === "pending" ? `Context ${context.text.toLowerCase()}` : `${context.text} context`}${condition ? `, ${condition.charAt(0).toLowerCase()}${condition.slice(1)}` : ""}`;
/** What stands under a price: a doubt about it, or else when it applied, if that is not today, and the context window. */
const laneNote = (row: BoardRow) => (row.price.state === "kept" ? row.price.caveat : [row.price.caveat, contextNote(row)].filter(Boolean).join(" · "));

/** The price of each selected model as two bars from zero: what you send and what it writes. */
export function PriceLanes({ models, asOf, current }: { models: readonly ModelView[]; asOf: string; current?: string }) {
  const rows = models.map((m) => boardRow(m, asOf)), scale = priceScale(rows.flatMap((row) => (row.rates ? [row.rates.input, row.rates.output] : [])));
  const decimals = scale.ticks.some((tick) => !Number.isInteger(tick.price)) ? 2 : 0;
  return (
    <div className="price-lanes">
      <LaneKey items={[["sent", "What you send"], ["written", "What the model writes"]]} />
      <ol className="lanes">
        {rows.map((row) => (
          <Lane key={row.id} model={row} quiet={!!current && row.id !== current} value={row.price.parts ? <span title={row.price.title}><small>{row.price.parts[0]} / </small>{row.price.parts[1].replace("From ", "")}</span> : <span className="lane-none">{row.price.text}</span>} note={laneNote(row)}>
            {scale.ticks.map((tick) => <i key={tick.price} className="lane-line" style={{ left: share(tick.at) }} />)}
            {row.rates && [row.rates.input, row.rates.output].map((price, i) => <i key={i} className={`lane-bar ${i ? "is-written" : "is-sent"}`} style={{ width: share(scale.at(price)) }} />)}
          </Lane>
        ))}
      </ol>
      {rows.some((row) => row.rates) && <LaneAxis ticks={scale.ticks.map((tick) => ({ at: tick.at, label: `$${tick.price.toFixed(tick.price ? decimals : 0)}` }))} />}
    </div>
  );
}
