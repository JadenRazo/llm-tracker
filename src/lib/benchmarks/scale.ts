// The scale one benchmark is drawn on. A percentage always runs from 0 to 100,
// money starts at zero, and only an open-ended index is cut to the values shown:
// its ends are printed under the drawing.

import { formatScore, type BenchmarkCell } from "./compare";
import type { BenchmarkDefinition } from "./registry";

export interface LaneScale { low: number; high: number; ticks: { at: number; label: string }[]; cut: boolean; at: (value: number) => number }

export function laneScale(spec: Pick<BenchmarkDefinition, "unit">, cells: readonly BenchmarkCell[]): LaneScale {
  const values = cells.flatMap((cell) => [cell.primary, ...cell.others].flatMap((r) => (r ? [r.score, r.low ?? r.score, r.high ?? r.score] : [])));
  let low = 0, high = 100, cut = false;
  if (spec.unit === "usd") {
    const most = Math.max(1, ...values), step = 10 ** Math.floor(Math.log10(most));
    high = Math.ceil(most / step) * step;
  } else if (spec.unit === "index" && values.some((v) => v > 100)) {
    cut = true;
    low = Math.floor((Math.min(...values) - 2) / 5) * 5;
    high = Math.ceil((Math.max(...values) + 2) / 5) * 5;
  }
  const at = (value: number) => Math.min(1, Math.max(0, (value - low) / (high - low)));
  const middle = (low + high) / 2;
  return { low, high, cut, at, ticks: [low, middle, high].map((value) => ({ at: at(value), label: spec.unit === "percent" ? `${value}%` : formatScore(value, spec.unit) })) };
}
