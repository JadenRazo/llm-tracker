// The scale one benchmark is drawn on. A percentage always runs from 0 to 100,
// money always includes zero and goes below it only for a loss, and only an
// open-ended index is cut to the values shown: its ends are printed under the
// drawing.

import { formatScore, type BenchmarkCell } from "./compare";
import type { BenchmarkDefinition } from "./registry";

export interface LaneScale { low: number; high: number; ticks: { at: number; label: string }[]; cut: boolean; at: (value: number) => number }

/** The next round amount: 22 becomes 30. Up to ten it is even, so that half of it is a whole amount too. */
const roundUp = (amount: number) => {
  const step = amount > 10 ? 10 ** Math.floor(Math.log10(amount)) : 2;
  return Math.ceil(amount / step) * step;
};

export function laneScale(spec: Pick<BenchmarkDefinition, "unit">, cells: readonly BenchmarkCell[]): LaneScale {
  const values = cells.flatMap((cell) => [cell.primary, ...cell.others].flatMap((r) => (r ? [r.score, r.low ?? r.score, r.high ?? r.score] : [])));
  let low = 0, high = 100, cut = false;
  if (spec.unit === "usd") {
    low = 0 - roundUp(Math.max(0, ...values.map((v) => -v)));
    high = roundUp(Math.max(low ? 0 : 1, ...values));
  } else if (spec.unit === "index" && values.some((v) => v > 100)) {
    cut = true;
    low = Math.floor((Math.min(...values) - 2) / 5) * 5;
    high = Math.ceil((Math.max(...values) + 2) / 5) * 5;
  }
  const at = (value: number) => Math.min(1, Math.max(0, (value - low) / (high - low)));
  // Money is marked at zero and in steps of half the longer side, so a short side goes without a label instead of crowding the zero.
  const half = Math.max(-low, high) / 2;
  const marks = spec.unit === "usd" ? [-2, -1, 0, 1, 2].map((n) => n * half).filter((value) => value >= low && value <= high) : [low, (low + high) / 2, high];
  return { low, high, cut, at, ticks: marks.map((value) => ({ at: at(value), label: spec.unit === "percent" ? `${value}%` : formatScore(value, spec.unit) })) };
}
