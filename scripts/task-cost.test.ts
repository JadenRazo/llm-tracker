import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { JobBoard, type JobRow } from "@/components/board/job-board";
import { boardRow } from "@/lib/lineup/board";
import { PENDING_TEXT, type ModelView } from "@/lib/lineup/view";
import { priceScale } from "@/lib/price-scale";
import { PROVIDERS } from "@/lib/providers";
import { JOBS, REREAD_SHARE, WORDS_PER_MILLION, fits, jobCost, jobTokens, money, rounded, stops, type JobSize, type Limits, type Rates } from "@/lib/task-cost";

// Amounts are worked out by hand here, never by the code under test.
const near = (actual: number, expected: number, what?: string) => assert.ok(Math.abs(actual - expected) < 1e-9, `${what ?? "amount"}: ${actual}, expected ${expected}`);
const size = (values: Partial<JobSize>): JobSize => ({ reads: 0, writes: 0, thinks: 0, view: 0, steps: 1, times: 1, ...values });
const FLAT: Rates = { input: 2, output: 10 };
const job = (key: string) => JOBS.find((one) => one.key === key)!;
const cost = (rates: Rates, values: Partial<JobSize>) => jobCost(rates, jobTokens(size(values), "tokens", "openai"));

test("a job costs its new text, a tenth for text read again, and its writing and thinking at the output price", () => {
  near(cost(FLAT, { reads: 1_000_000 }), 2);
  near(cost(FLAT, { writes: 1_000_000 }), 10);
  near(cost(FLAT, { thinks: 1_000_000 }), 10, "thinking is billed as output");
  // 10 steps x 100,000 tokens = 1M read again, at a tenth of $2.
  near(cost(FLAT, { view: 100_000, steps: 10 }), 0.2);
  assert.equal(REREAD_SHARE, 0.1);
  near(cost(FLAT, { reads: 1_000, writes: 500, thinks: 500, times: 100 }), 1.2); // 100 x ($0.002 + $0.01)
});

test("a price step applies to a request above it, in dollars or as a multiplier, and never at the exact limit", () => {
  const dollars: Rates = { input: 0.1, output: 0.5, startingAt: true, longContext: { above: 100_000, input: 0.5, output: 2.5 } };
  near(cost(dollars, { reads: 100_000, writes: 10_000 }), 0.015, "at the limit"); // $0.01 + $0.005
  near(cost(dollars, { reads: 100_001, writes: 10_000 }), 0.0750005, "one token more"); // $0.0500005 + $0.025
  const times: Rates = { input: 8, output: 40, longContext: { above: 272_000, inputMultiplier: 2, outputMultiplier: 1.5 } };
  near(cost(times, { reads: 272_000, writes: 1_000 }), 2.216); // $2.176 + $0.04
  near(cost(times, { reads: 300_000, writes: 1_000 }), 4.86); // 0.3 x $16 + 0.001 x $60
  // A long job of short requests stays at the lower price: 20 requests of 200,000 tokens.
  near(cost(times, { view: 200_000, steps: 20 }), 3.2); // 4M x $8 / 10
  // The same job with 300,000 in view passes the limit at every step.
  near(cost(times, { view: 300_000, steps: 20 }), 9.6); // 6M x $16 / 10
});

test("words become tokens at the rate each lab states", () => {
  const written = (provider: (typeof PROVIDERS)[number]) => jobTokens(size({ writes: WORDS_PER_MILLION[provider].words }), "words", provider).written;
  for (const provider of PROVIDERS) near(written(provider), 1_000_000, provider);
  assert.deepEqual([WORDS_PER_MILLION.claude.words, WORDS_PER_MILLION.openai.words, WORDS_PER_MILLION.gemini.words], [555_000, 750_000, 700_000]);
  for (const { url } of Object.values(WORDS_PER_MILLION)) assert.match(url, /^https:\/\//);
  assert.equal(jobTokens(size({ writes: 900 }), "tokens", "claude").written, 900, "a job measured in tokens keeps them");
});

test("the jobs at their first sizes, worked out by hand", () => {
  // 100 emails: 500 words read, 300 written or thought. At 750,000 words per 1M tokens: 666.67 and 400 tokens each.
  near(jobCost(FLAT, jobTokens(job("email").size, "words", "openai")), 100 * ((500 / 0.75) * 2 + 400 * 10) / 1e6);
  assert.equal(money(jobCost(FLAT, jobTokens(job("email").size, "words", "openai"))), "$0.53");
  // The coding session: 51,200 new, 940,000 read again and 5,300 written, as in the documented example.
  const bug = jobTokens(job("bug").size, job("bug").unit, "claude");
  assert.deepEqual([bug.fresh, bug.again, bug.written], [51_200, 940_000, 5_300]);
  near(jobCost(FLAT, bug), 0.3434); // $0.1024 + $0.188 + $0.053
  near(jobCost(FLAT, jobTokens(job("day").size, job("day").unit, "claude")), 6.868); // 20 of them
  assert.equal(job("report").doing(job("report").size), "Summarizing a 50-page report");
});

test("each job names its two amounts correctly and can be changed at every size it states", () => {
  for (const { key, size: at, amounts: [whole, other], sliders } of JOBS) {
    const count = (name: string) => Number(name.match(/^[\d,]+/)![0].replace(",", ""));
    near(other.share, count(other.name) / count(whole), key);
    for (const slider of sliders) assert.equal(stops(at[slider.key])[5], at[slider.key], `${key}: ${slider.key} starts in the middle`);
  }
});

test("a request beyond a documented limit has no amount; an unknown limit rules nothing out", () => {
  const none: Limits = { context: null, maxInput: null, maxOutput: null, shared: false };
  const one = jobTokens(size({ reads: 900_000, writes: 120_000 }), "tokens", "openai");
  assert.ok(fits(none, one));
  assert.ok(fits({ ...none, context: 1_000_000 }, one) && !fits({ ...none, context: 1_000_000, shared: true }, one), "a shared window holds both");
  assert.ok(!fits({ ...none, maxInput: 899_999 }, one) && fits({ ...none, maxInput: 900_000 }, one));
  assert.ok(!fits({ ...none, maxOutput: 119_999 }, one));
  // Limits count for a request, not for a whole job.
  assert.ok(fits({ ...none, context: 200_000 }, jobTokens(size({ view: 100_000, steps: 50 }), "tokens", "openai")));
});

test("amounts, round numbers and slider stops", () => {
  assert.deepEqual([0, 0.0099, 0.01, 0.425, 2.884, 99.5, 1_240.4].map(money), ["$0.00", "under 1¢", "$0.01", "$0.43", "$2.88", "$99.50", "$1,240"]);
  assert.deepEqual([28_409, 667, 95, 7, 0].map(rounded), [28_000, 670, 95, 7, 0]);
  assert.deepEqual(stops(500), [50, 100, 150, 250, 380, 500, 750, 1_000, 1_500, 2_500, 5_000]);
  assert.deepEqual(stops(47_000)[5], 47_000);
});

test("prices are drawn from zero, so twice the length is twice the price", () => {
  const { at, ticks } = priceScale([8, 40, 4, 20]);
  assert.deepEqual(ticks.map((tick) => tick.price), [0, 10, 20, 30, 40]);
  assert.deepEqual([at(0), at(10), at(20), at(40)], [0, 0.25, 0.5, 1]);
  const small = priceScale([0.1, 0.5]);
  near(small.at(0.5) / small.at(0.1), 5);
  assert.ok(small.ticks.length >= 3 && small.ticks.length <= 6);
  assert.deepEqual(priceScale([]).ticks[0], { price: 0, at: 0 }, "no price, no error");
});

// ---- What the page says -----------------------------------------------------

const row = (id: string, provider: JobRow["provider"], rates: Rates | null, limits: Partial<Limits> = {}): JobRow => ({ id, name: `Model ${id}`, provider, rates, limits: { context: null, maxInput: null, maxOutput: null, shared: false, ...limits }, missing: "Not published yet" });
const NAMES = { claude: "Lab C", openai: "Lab O", gemini: "Lab G" };
const page = (rows: JobRow[]) => renderToStaticMarkup(createElement(JobBoard, { rows, names: NAMES }));
const order = (html: string) => [...html.matchAll(/data-job-row="([^"]+)"/g)].map((m) => m[1]);

test("the first answer is complete without a script: a sentence, bars from cheap to dear, and every job in a table", () => {
  const html = page([row("dear", "openai", { input: 8, output: 40 }), row("cheap", "openai", { input: 0.8, output: 4 }), row("middle", "openai", FLAT)]);
  assert.deepEqual(order(html), ["cheap", "middle", "dear"]);
  assert.match(html, /Answering 100 emails costs <b>\$0\.21<\/b> to <b>\$2\.13<\/b>, depending on the model\./);
  // The bars keep the proportions of the amounts: a tenth of the price is a tenth of the length.
  assert.match(html, /data-job-row="cheap"[^>]*--share:0\.1(?:0000\d*)?["&;]/);
  assert.match(html, /data-job-row="dear"[^>]*--share:1["&;]/);
  for (const { tab, amounts } of JOBS) assert.ok(html.includes(`<span>${tab}</span> <small>${amounts[0]}</small>`), tab);
});

test("a model without a price, or too small for the job, is listed last and says why", () => {
  const html = page([row("unpriced", "claude", null), row("small", "openai", FLAT, { context: 100 }), row("floor", "gemini", { ...FLAT, startingAt: true }), row("dear", "openai", { input: 8, output: 40 })]);
  assert.deepEqual(order(html).slice(0, 2), ["floor", "dear"]);
  const of = (id: string) => html.match(new RegExp(`<li data-job-row="${id}".*?</li>`))![0];
  assert.ok(of("unpriced").includes("Not published yet") && !of("unpriced").includes("$"));
  assert.ok(of("small").includes("Too long for one request") && !of("small").includes("$"));
  assert.ok(of("floor").includes("from $0.57"), "a price that is only a floor stays one");
  assert.ok(page([row("unpriced", "claude", null)]).includes("No price could be read just now."));
});

test("a list price says the price of a longer request in dollars, however the lab states it", () => {
  const view = (longContext: Rates["longContext"]) => {
    const pricing = { input: 0.1, output: 0.5, changes: [], note: "", longContext };
    const field = { state: "verified", text: "", dated: null, note: null, verifiedAt: null, sourceUrl: null };
    return boardRow({ id: "m", name: "M", provider: "openai", flagship: false, tagline: null, values: { pricing }, price: { ...field, input: "$0.10", output: "$0.50" }, fields: { pricing: field, context: { ...field, state: "pending", text: PENDING_TEXT } } } as unknown as ModelView, "2026-12-26");
  };
  assert.equal(view({ above: 272_000, inputMultiplier: 2, outputMultiplier: 1.5 }).longPrice, "Above 272K tokens: $0.20 sent, $0.75 written");
  assert.equal(view({ above: 100_000, input: 0.5, output: 2.5 }).longPrice, "Above 100K tokens: $0.50 sent, $2.50 written");
  assert.equal(view(undefined).longPrice, null);
});
