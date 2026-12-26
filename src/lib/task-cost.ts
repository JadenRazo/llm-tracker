// What an everyday job costs at the published list prices. Pure: plain numbers
// in and out. A result is an estimate of the token bill only: batch and service
// tiers, tools, storage and taxes are not part of it. Nor is the extra price
// some labs ask for text that is written to the cache, so that reading it again
// is cheap: usually 1.25 times the input price instead of 1.
//
// The sizes of the jobs are examples of ours, not measurements of any model.
// Where each one comes from stands beside it, on the page as well as here.

import type { Provider } from "@/lib/providers";

export interface Rates {
  /** Dollars per 1M tokens, as in effect today. */
  input: number;
  output: number;
  /** Text read again from the cache. Absent when the lab's page does not state it. */
  cachedInput?: number;
  /** The published price is a floor ("starting at"). */
  startingAt?: boolean;
  longContext?: { above: number; input?: number; output?: number; cachedInput?: number; inputMultiplier?: number; outputMultiplier?: number; cachedInputMultiplier?: number };
}
export interface Limits { context: number | null; maxInput: number | null; maxOutput: number | null; shared: boolean }

/** English words in 1M tokens, as each lab states it. Read on 26 December 2026. */
export const WORDS_PER_MILLION: Record<Provider, { words: number; url: string }> = {
  // "1M tokens is roughly 555k words", for the models since the tokenizer changed.
  claude: { words: 555_000, url: "https://platform.claude.com/docs/en/models/overview" },
  // "1 token is approximately three-quarters of a word"
  openai: { words: 750_000, url: "https://help.openai.com/en/articles/4936856-understanding-and-counting-tokens" },
  // "100 tokens is equal to about 60-80 English words": the middle.
  gemini: { words: 700_000, url: "https://aistudio.google.com/docs/tokens" },
};

/** "about 555,000 to 750,000 words", for a page that prices the models of several labs. */
export function wordRange(): string {
  const counts = Object.values(WORDS_PER_MILLION).map((one) => one.words);
  return `about ${Math.min(...counts).toLocaleString("en-US")} to ${Math.max(...counts).toLocaleString("en-US")} words`;
}

/**
 * Text a model reads again at every step of a longer job is billed at a reduced
 * "cached" price, which is counted as the lab states it for the model. Only when
 * none could be read is this share of the input price counted instead, and
 * `assumesReread` says so. The current models charge 2.5 to 10 percent (26
 * December 2026); the highest is taken, so the stand-in is not too low for them.
 */
export const REREAD_SHARE = 0.1;

export interface JobSize {
  /** New text, read once at the full price. */
  reads: number;
  writes: number;
  /** Reasoning before the answer. Every lab bills it as output. */
  thinks: number;
  /** Text kept in view and read again at each step. */
  view: number;
  steps: number;
  /** How many of these make the job: 100 emails, 20 tasks in a day. */
  times: number;
}
export type SizeKey = keyof JobSize;

export interface Job {
  key: string;
  tab: string;
  /** Fills "… costs $1 to $2, depending on the model." */
  doing: (size: JobSize) => string;
  /** Words are turned into tokens at each lab's own rate. A job measured in tokens keeps them. */
  unit: "words" | "tokens";
  size: JobSize;
  /** The two amounts of a row: for the job itself, then for a different number of them. */
  amounts: readonly [string, { name: string; share: number }];
  sliders: readonly { key: SizeKey; label: string; about: string }[];
  source: { text: string; label: string; url: string } | null;
}

const pagesOf = (words: number) => (words / 500).toLocaleString("en-US");
const COSTS_GUIDE = "https://code.claude.com/docs/en/costs";
const THINKS = { key: "thinks", label: "It thinks", about: "billed like writing, even when you never see it" } as const;
const VIEW = { key: "view", label: "Text it keeps in view", about: "read again at every step, at a lower price" } as const;

export const JOBS: readonly Job[] = [
  {
    key: "email", tab: "Answer emails", doing: () => "Answering 100 emails", unit: "words",
    size: { reads: 500, writes: 100, thinks: 200, view: 0, steps: 1, times: 100 },
    amounts: ["100 emails", { name: "1,000 emails", share: 10 }],
    sliders: [
      { key: "reads", label: "It reads", about: "the message, the thread and your instructions" },
      { key: "writes", label: "It writes", about: "the answer" },
      THINKS,
    ],
    source: { text: "Emails of 50 to 125 words got the most replies in a study of more than 40 million.", label: "Boomerang", url: "https://blog.boomerangapp.com/2016/02/7-tips-for-getting-more-responses-to-your-emails-with-data/" },
  },
  {
    key: "report", tab: "Summarize a long report", doing: ({ reads }) => `Summarizing a ${pagesOf(reads)}-page report`, unit: "words",
    size: { reads: 25_000, writes: 500, thinks: 1_000, view: 0, steps: 1, times: 1 },
    amounts: ["1 report", { name: "100 reports", share: 100 }],
    sliders: [
      { key: "reads", label: "It reads", about: "at 500 words a page" },
      { key: "writes", label: "It writes", about: "the summary" },
      THINKS,
    ],
    source: null,
  },
  {
    key: "bug", tab: "Fix a bug", doing: () => "Fixing a bug with a coding agent", unit: "tokens",
    size: { reads: 51_200, writes: 5_300, thinks: 0, view: 47_000, steps: 20, times: 1 },
    amounts: ["1 bug", { name: "100 bugs", share: 100 }],
    sliders: [
      { key: "reads", label: "New text it reads", about: "files, commands and their output" },
      VIEW,
      { key: "steps", label: "Steps", about: "one request to the model each" },
      { key: "writes", label: "It writes and thinks", about: "code, commands and reasoning" },
    ],
    source: { text: "The sizes are those of the example session in Anthropic’s guide to costs. Dividing it into 20 steps is our guess.", label: "Claude Code docs", url: COSTS_GUIDE },
  },
  {
    key: "day", tab: "A day of coding", doing: () => "A day of coding with an agent", unit: "tokens",
    size: { reads: 51_200, writes: 5_300, thinks: 0, view: 47_000, steps: 20, times: 20 },
    amounts: ["1 day", { name: "20 days", share: 20 }],
    sliders: [
      { key: "times", label: "Tasks in the day", about: "each as large as the bug fix" },
      VIEW,
      { key: "steps", label: "Steps in a task", about: "one request to the model each" },
    ],
    source: { text: "20 tasks a day is our guess. To compare: Anthropic reports about $13 per developer and active day on average, and less than $30 for nine out of ten.", label: "Claude Code docs", url: COSTS_GUIDE },
  },
];

export interface JobTokens { fresh: number; again: number; written: number; steps: number; times: number }

/** The tokens of one task of a job, as this lab counts them. */
export function jobTokens({ reads, writes, thinks, view, steps, times }: JobSize, unit: Job["unit"], provider: Provider): JobTokens {
  const count = (n: number) => (unit === "words" ? (n * 1_000_000) / WORDS_PER_MILLION[provider].words : n);
  return { fresh: count(reads), again: count(view * steps), written: count(writes + thinks), steps, times };
}

/** What one request of the job sends on average. Price steps and limits apply to a request, not to the job. */
const perRequest = ({ fresh, again, steps }: JobTokens) => (fresh + again) / steps;

/** The prices the requests of a job are billed at. Requests above the stated threshold have the long-context rates. `again` is null when the lab states no price for text read again at that length: the price of a shorter request is not used for a longer one. */
function billed(rates: Rates, tokens: JobTokens): { input: number; output: number; again: number | null } {
  const { input, output, cachedInput, longContext: long } = rates;
  if (!long || perRequest(tokens) <= long.above) return { input, output, again: cachedInput ?? null };
  return {
    input: long.input ?? input * (long.inputMultiplier ?? 1),
    output: long.output ?? output * (long.outputMultiplier ?? 1),
    again: long.cachedInput ?? (cachedInput !== undefined && long.cachedInputMultiplier !== undefined ? cachedInput * long.cachedInputMultiplier : null),
  };
}

/** Dollars for the whole job. */
export function jobCost(rates: Rates, tokens: JobTokens): number {
  const { fresh, again, written, times } = tokens, price = billed(rates, tokens);
  return ((fresh * price.input + again * (price.again ?? price.input * REREAD_SHARE) + written * price.output) / 1_000_000) * times;
}

/** Whether `jobCost` counted text read again at `REREAD_SHARE`, because the lab states no price for it. A page that shows the amount should say so. */
export const assumesReread = (rates: Rates, tokens: JobTokens): boolean => tokens.again > 0 && billed(rates, tokens).again === null;
/** How a page says it, when that is so for every amount it stands beside. */
export const REREAD_ASSUMED = "Text that is read again is counted at a tenth of the price of new text, because no lower price for it could be read just now.";

/** Whether one request stays inside the documented limits. An unknown limit does not rule a model out. */
export function fits({ context, maxInput, maxOutput, shared }: Limits, tokens: JobTokens): boolean {
  const sent = perRequest(tokens), received = tokens.written / tokens.steps;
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

/** Two significant digits: 28,409 is said as 28,000. */
export function rounded(n: number): number {
  const step = 10 ** Math.max(0, Math.floor(Math.log10(Math.max(1, n))) - 1);
  return Math.round(n / step) * step;
}

const FACTORS = [0.1, 0.2, 0.3, 0.5, 0.75, 1, 1.5, 2, 3, 5, 10];
/** The stops of a slider: from a tenth to ten times what we assume, which stands in the middle. */
export const stops = (base: number) => FACTORS.map((factor) => (factor === 1 ? base : Math.max(1, rounded(base * factor))));
