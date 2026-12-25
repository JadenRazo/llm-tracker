// What one task costs at the published standard rates. Pure: plain numbers in
// and out. A result is an estimate of the token bill only: caching, batch and
// service tiers, tools and taxes are not part of it.

export interface Rates {
  /** Dollars per 1M tokens, as in effect today. */
  input: number;
  output: number;
  /** The published price is a floor ("starting at"). */
  startingAt?: boolean;
  longContext?: { above: number; input?: number; output?: number; inputMultiplier?: number; outputMultiplier?: number };
}
export interface Limits { context: number | null; maxInput: number | null; maxOutput: number | null; shared: boolean }
export interface Task { sent: number; received: number; times: number }

/** Dollars for all the requests of a task. Above the stated threshold a request is billed at the long-context rates. */
export function taskCost(rates: Rates, { sent, received, times }: Task): number {
  const long = rates.longContext && sent > rates.longContext.above ? rates.longContext : null;
  const input = long ? long.input ?? rates.input * (long.inputMultiplier ?? 1) : rates.input;
  const output = long ? long.output ?? rates.output * (long.outputMultiplier ?? 1) : rates.output;
  return (sent * input + received * output) / 1_000_000 * times;
}

/** Whether one request stays inside the documented limits. An unknown limit does not rule a model out. */
export function fits({ context, maxInput, maxOutput, shared }: Limits, { sent, received }: Task): boolean {
  if (maxInput !== null && sent > maxInput) return false;
  if (maxOutput !== null && received > maxOutput) return false;
  return context === null || (shared ? sent + received : sent) <= context;
}

/** "$0.42", "$1,240", "under 1¢". */
export function money(dollars: number): string {
  if (dollars > 0 && dollars < 0.01) return "under 1¢";
  const whole = dollars >= 100;
  return `$${dollars.toLocaleString("en-US", { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2 })}`;
}

const STEPS = [1, 2, 5];
/** 1, 2, 5, 10, 20 and so on, from `low` to `high`: the stops of a slider. */
export const stops = (low: number, high: number) => Array.from({ length: 24 }, (_, i) => STEPS[i % 3] * 10 ** Math.floor(i / 3)).filter((n) => n >= low && n <= high);
export const SENT = stops(100, 1_000_000), RECEIVED = stops(50, 100_000), TIMES = stops(1, 100_000);

/** English text, by the usual rule of thumb: 1,000 tokens are about 750 words, and a page holds 500. */
export function pages(tokens: number): string {
  const words = tokens * 0.75;
  if (words < 500) return `about ${Math.round(words / 25) * 25} words`;
  const n = Math.round(words / 500);
  return n === 1 ? "about 1 page" : `about ${n.toLocaleString("en-US")} pages`;
}

export const TASKS: { label: string; task: Task }[] = [
  { label: "Answer customer emails", task: { sent: 1_000, received: 200, times: 1_000 } },
  { label: "Summarize long reports", task: { sent: 100_000, received: 2_000, times: 50 } },
  { label: "Write code in a project", task: { sent: 50_000, received: 5_000, times: 500 } },
  { label: "Sort a busy inbox", task: { sent: 500, received: 50, times: 50_000 } },
];
