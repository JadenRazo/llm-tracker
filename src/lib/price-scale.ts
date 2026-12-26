// One scale for the prices of a few models, from zero, so that twice the length is twice the price.

/** The share of the width for a price, and its ticks at round numbers. */
export function priceScale(prices: readonly number[]) {
  const most = Math.max(0, ...prices) || 1, rough = most / 4, power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((n) => n * power).find((n) => n >= rough * 0.999)!, end = Math.ceil(most / step - 1e-9) * step;
  const at = (price: number) => Math.min(1, Math.max(0, price / end));
  return { at, ticks: Array.from({ length: Math.round(end / step) + 1 }, (_, i) => ({ price: i * step, at: (i * step) / end })) };
}
