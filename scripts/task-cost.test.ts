import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { JobBoard, type JobRow } from "@/components/board/job-board";
import { boardRow, jobsAt } from "@/lib/lineup/board";
import type { FieldValues } from "@/lib/lineup/types";
import { PENDING_TEXT, type ModelView } from "@/lib/lineup/view";
import { priceScale } from "@/lib/price-scale";
import { PROVIDERS } from "@/lib/providers";
import { JOBS, REREAD_ASSUMED, REREAD_SHARE, WORDS_PER_MILLION, assumesReread, fits, jobCost, jobTokens, money, rounded, stops, type JobSize, type Limits, type Rates } from "@/lib/task-cost";

// Amounts are worked out by hand here, never by the code under test.
const near = (actual: number, expected: number, what?: string) => assert.ok(Math.abs(actual - expected) < 1e-9, `${what ?? "amount"}: ${actual}, expected ${expected}`);
const size = (values: Partial<JobSize>): JobSize => ({ reads: 0, writes: 0, thinks: 0, view: 0, steps: 1, times: 1, ...values });
const FLAT: Rates = { input: 2, output: 10 };
const job = (key: string) => JOBS.find((one) => one.key === key)!;
const cost = (rates: Rates, values: Partial<JobSize>) => jobCost(rates, jobTokens(size(values), "tokens", "openai"));

test("a job costs its new text, its text read again, and its writing and thinking at the output price", () => {
  near(cost(FLAT, { reads: 1_000_000 }), 2);
  near(cost(FLAT, { writes: 1_000_000 }), 10);
  near(cost(FLAT, { thinks: 1_000_000 }), 10, "thinking is billed as output");
  // 10 steps x 100,000 tokens = 1M read again: at the stated $0.05, or at a tenth of $2 when no price is stated.
  near(cost({ ...FLAT, cachedInput: 0.05 }, { view: 100_000, steps: 10 }), 0.05);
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

test("text read again in a longer request has the long-context price, never the one of a shorter request", () => {
  const again = (rates: Rates, view: number) => { const tokens = jobTokens(size({ view, steps: 20 }), "tokens", "openai"); return [Number(jobCost(rates, tokens).toFixed(9)), assumesReread(rates, tokens)]; };
  const dollars: Rates = { input: 8, output: 40, cachedInput: 0.4, longContext: { above: 272_000, input: 16, output: 60, cachedInput: 0.8 } };
  assert.deepEqual(again(dollars, 272_000), [2.176, false], "at the limit"); // 5.44M x $0.40
  assert.deepEqual(again(dollars, 300_000), [4.8, false]); // 6M x $0.80
  const times: Rates = { input: 2, output: 10, cachedInput: 0.1, longContext: { above: 272_000, inputMultiplier: 2, outputMultiplier: 1.5, cachedInputMultiplier: 2 } };
  assert.deepEqual(again(times, 300_000), [1.2, false]); // 6M x $0.10 x 2
  // Stated for short requests only: a longer one counts a tenth of its own input price, and says so.
  const short: Rates = { ...dollars, longContext: { above: 272_000, input: 16, output: 60 } };
  assert.deepEqual(again(short, 200_000), [1.6, false]); // 4M x $0.40
  assert.deepEqual(again(short, 300_000), [9.6, true]); // 6M x $16 / 10
  // A multiplier with nothing to multiply is no price either.
  assert.deepEqual(again({ ...times, cachedInput: undefined }, 300_000), [2.4, true]); // 6M x $4 / 10
});

test("a job says when no price for text read again was stated, and only when it reads some again", () => {
  const tokens = (key: string) => jobTokens(job(key).size, job(key).unit, "claude");
  assert.deepEqual(JOBS.map(({ key }) => assumesReread(FLAT, tokens(key))), [false, false, true, true]);
  assert.deepEqual(JOBS.map(({ key }) => assumesReread({ ...FLAT, cachedInput: 0.2 }, tokens(key))), [false, false, false, false]);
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
  near(jobCost(FLAT, bug), 0.3434); // no price for text read again: $0.1024 + $0.188 + $0.053
  near(jobCost(FLAT, jobTokens(job("day").size, job("day").unit, "claude")), 6.868); // 20 of them
  // List prices of 26 December 2026: new text, text read again, writing.
  for (const [input, cachedInput, output, dollars, shown, day] of [
    [8, 0.2, 40, 0.8096, "$0.81", "$16.19"], // $0.4096 + $0.188 + $0.212: a share of 2.5 percent. A tenth would be $1.37.
    [8, 0.4, 40, 0.9976, "$1.00", "$19.95"], // $0.4096 + $0.376 + $0.212: 5 percent
    [4, 0.2, 20, 0.4988, "$0.50", "$9.98"], // $0.2048 + $0.188 + $0.106: 5 percent
    [0.1, 0.01, 0.5, 0.01717, "$0.02", "$0.34"], // $0.00512 + $0.0094 + $0.00265: 10 percent, as was assumed
  ] as const) {
    const rates: Rates = { input, output, cachedInput };
    near(jobCost(rates, bug), dollars);
    assert.deepEqual([money(jobCost(rates, bug)), money(jobCost(rates, jobTokens(job("day").size, job("day").unit, "claude")))], [shown, day]);
  }
  near(jobCost({ input: 8, output: 40 }, bug), 1.3736);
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

test("the page says at which price text read again was counted", () => {
  const rates = { input: 2, output: 10 }, note = (rows: JobRow[]) => page(rows).match(/<p class="job-note">(.*?)<\/p>/)![1];
  // The first job reads nothing again, so it says nothing about it.
  assert.doesNotMatch(note([row("a", "openai", rates)]), /read again is counted/);
  assert.match(note([row("a", "openai", rates)]), /keeping text ready to be read again, searches, other tools and taxes are not counted\./);
});

test("an estimate at the stand-in price says so where it is sent without a script: under the table and on the model's page", () => {
  const known = { ...FLAT, cachedInput: 0.2 }, note = (...rows: JobRow[]) => page(rows).match(/<details class="job-table">.*?<p class="job-note">(.*?)<\/p><\/details>/)?.[1];
  assert.equal(note(row("a", "openai", FLAT), row("b", "claude", FLAT)), REREAD_ASSUMED);
  assert.equal(note(row("a", "openai", known), row("b", "claude", FLAT)), "Text that is read again is counted at the lower price each lab states for it. For Model b no such price could be read, so a tenth of the price of new text is counted.");
  assert.equal(note(row("a", "openai", known)), "Text that is read again is counted at the lower price each lab states for it.");
  // A model without an amount in those columns has nothing to explain.
  assert.equal(note(row("a", "openai", known), row("b", "claude", null), row("c", "claude", FLAT, { context: 100 })), "Text that is read again is counted at the lower price each lab states for it.");
  assert.equal(note(row("b", "claude", null)), undefined);
  const at = (rates: Rates) => jobsAt({ ...row("m", "openai", rates) });
  assert.equal(at({ input: 8, output: 40 }), `Answering 100 emails costs about $2.13, and a day of coding with an agent about $27.47. ${REREAD_ASSUMED}`);
  assert.equal(at({ input: 8, output: 40, cachedInput: 0.2 }), "Answering 100 emails costs about $2.13, and a day of coding with an agent about $16.19.");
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

/** The board row of a stored price. */
function stored(pricing: Partial<FieldValues["pricing"]>, asOf = "2026-12-26") {
  const field = { state: "verified", text: "", dated: null, note: null, verifiedAt: null, sourceUrl: null };
  return boardRow({ id: "m", name: "M", provider: "openai", flagship: false, tagline: null, values: { pricing: { changes: [], note: "", ...pricing } }, price: { ...field, input: "$0.10", output: "$0.50" }, fields: { pricing: field, context: { ...field, state: "pending", text: PENDING_TEXT } } } as unknown as ModelView, asOf);
}

test("a stored price reaches the amount: with its cached price, without one, and after a change", () => {
  const bug = jobTokens(job("bug").size, job("bug").unit, "openai");
  const at = (pricing: Partial<FieldValues["pricing"]>, asOf?: string) => { const rates = stored(pricing, asOf).rates!; return [Number(jobCost(rates, bug).toFixed(9)), assumesReread(rates, bug)]; };
  assert.deepEqual(at({ input: 8, output: 40, cachedInput: 0.2 }), [0.8096, false]);
  assert.deepEqual(at({ input: 8, output: 40 }), [1.3736, true], "stored before the field existed");
  // From $2 / $10 / $0.05 to $4 / $20 on January 1, with and without a cached price of its own.
  const now = { input: 2, output: 10, cachedInput: 0.05 }, change = { effectiveAt: "2027-01-01", input: 4, output: 20 };
  assert.deepEqual(at({ ...now, changes: [change] }), [0.2024, false]); // $0.1024 + $0.047 + $0.053
  assert.deepEqual(at({ ...now, changes: [{ ...change, cachedInput: 0.2 }] }, "2027-01-01"), [0.4988, false]); // $0.2048 + $0.188 + $0.106
  assert.deepEqual(at({ ...now, changes: [change] }, "2027-01-01"), [0.6868, true], "the old $0.05 is not used with the new $4"); // $0.2048 + $0.376 + $0.106
});

test("a list price says the price of a longer request in dollars, however the lab states it", () => {
  const view = (longContext: Rates["longContext"]) => stored({ input: 0.1, output: 0.5, longContext });
  assert.equal(view({ above: 272_000, inputMultiplier: 2, outputMultiplier: 1.5 }).longPrice, "Above 272K tokens: $0.20 sent, $0.75 written");
  assert.equal(view({ above: 100_000, input: 0.5, output: 2.5 }).longPrice, "Above 100K tokens: $0.50 sent, $2.50 written");
  assert.equal(view(undefined).longPrice, null);
});
