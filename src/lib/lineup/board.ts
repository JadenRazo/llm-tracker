// The rows of the price board on the home page, from the same field states as
// every other page. Pure, and small enough to send to the browser.

import type { Provider } from "@/lib/providers";
import { JOBS, REREAD_ASSUMED, assumesReread, fits, jobCost, jobTokens, money, type Limits, type Rates } from "@/lib/task-cost";
import { listRow, ratesOn, usd, type FieldView, type ModelView, type ProviderView } from "./view";

export interface BoardField { text: string; state: FieldView["state"]; title: string; caveat: string | null }
export interface BoardRow {
  id: string; name: string; provider: Provider; flagship: boolean; tagline: string | null;
  /** The input and output price as stated ("$8", "From $0.10"), or null when either is missing. */
  price: BoardField & { parts: [string, string] | null };
  context: BoardField;
  /** "Higher above 272K", when a longer request has other rates. */
  condition: string | null;
  /** The same in dollars: "Above 272K tokens: $16 sent, $60 written". */
  longPrice: string | null;
  rates: Rates | null;
  limits: Limits;
}
export interface BoardLab { provider: Provider; checkedAt: string | null; failed: boolean; rows: BoardRow[] }

/** 1.05M, 922K, 400,000 stays readable in a narrow column; the exact number is the tooltip. */
export function shortTokens(n: number): string {
  if (n >= 1_000_000) return `${Number((n / 1_000_000).toFixed(2))}M`;
  return n >= 1_000 ? `${Number((n / 1_000).toFixed(1))}K` : String(n);
}
const caveat = (f: FieldView) => (f.state === "kept" ? `Last ${f.dated}. ${f.note}` : f.state === "recorded" ? f.dated : null);

export function boardRow(m: ModelView, asOf: string): BoardRow {
  const row = listRow(m), { pricing, context, output } = m.values;
  const long = pricing?.longContext, more = !!long && (long.input !== undefined ? long.input > pricing.input && long.output! > pricing.output : long.inputMultiplier! > 1 && long.outputMultiplier! > 1);
  const rates = pricing && row.price.parts ? { ...ratesOn(pricing, asOf), startingAt: pricing.startingAt, longContext: pricing.longContext } : null;
  // Multipliers become dollars here: a reader should not have to work them out.
  const above = (side: "input" | "output") => usd(Number((long![side] ?? rates![side] * long![`${side}Multiplier`]!).toFixed(6)));
  return {
    id: m.id, name: m.name, provider: m.provider, flagship: m.flagship, tagline: m.tagline,
    price: { text: row.price.parts ? row.price.parts.join(" / ") : row.price.field.text, state: row.price.field.state, title: row.price.title, caveat: caveat(row.price.field), parts: row.price.parts },
    context: { text: context ? shortTokens(context.tokens) : row.context.field.text, state: row.context.field.state, title: row.context.title, caveat: caveat(row.context.field) },
    condition: long ? `${more ? "Higher" : "Other rates"} above ${shortTokens(long.above)}` : null,
    longPrice: long && rates ? `Above ${shortTokens(long.above)} tokens: ${above("input")} sent, ${above("output")} written` : null,
    rates,
    limits: { context: context?.tokens ?? null, maxInput: context?.maxInput ?? null, maxOutput: output ? output.extended ?? output.tokens : null, shared: context?.kind === "shared" || context?.kind === "total" },
  };
}

/** One group per provider, flagship first, in the providers' own order. A provider without a usable lineup keeps its empty group. */
export function boardLabs(view: readonly ProviderView[], asOf: string): BoardLab[] {
  return view.map(({ provider, flagship, others, discoveredAt, discoveryFailed }) => ({
    provider, checkedAt: discoveredAt, failed: discoveryFailed, rows: flagship ? [flagship, ...others].map((m) => boardRow(m, asOf)) : [],
  }));
}

/** "Answering 100 emails costs about $1.44, and a day of …": two jobs of the home page, at the sizes assumed there. */
export function jobsAt({ rates, limits, provider }: Pick<BoardRow, "rates" | "limits" | "provider">): string | null {
  const [small, large] = [JOBS[0], JOBS[JOBS.length - 1]].map((job) => {
    const tokens = jobTokens(job.size, job.unit, provider);
    return rates && fits(limits, tokens) ? { what: job.doing(job.size), cost: money(jobCost(rates, tokens)), assumed: assumesReread(rates, tokens) } : null;
  });
  return small && large && `${small.what} costs about ${small.cost}, and ${large.what.charAt(0).toLowerCase()}${large.what.slice(1)} about ${large.cost}.${large.assumed ? ` ${REREAD_ASSUMED}` : ""}`;
}
