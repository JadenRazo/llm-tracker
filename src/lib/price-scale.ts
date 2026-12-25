// The shared scale of the price board. Apart from the rows, because the browser needs only this.

import type { BoardRow } from "@/lib/lineup/board";

/** A shared logarithmic scale for all prices: the share of the width for a price, and its ticks. */
export function priceScale(rows: readonly BoardRow[]) {
  const prices = rows.flatMap((row) => (row.rates ? [row.rates.input, row.rates.output] : [])).filter((n) => n > 0);
  const low = Math.log10(Math.min(0.1, ...prices)) - 0.12, high = Math.log10(Math.max(10, ...prices)) + 0.12;
  const at = (price: number) => Math.max(0, (Math.log10(Math.max(price, 1e-6)) - low) / (high - low));
  const ticks = Array.from({ length: Math.floor(high) - Math.ceil(low) + 1 }, (_, i) => 10 ** (Math.ceil(low) + i));
  return { at, ticks: ticks.map((price) => ({ price, at: at(price) })) };
}
