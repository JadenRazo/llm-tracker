import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ModelYears } from "@/components/history/model-years";
import { SeasonChart } from "@/components/season/season-chart";
import { benchmarkCell } from "@/lib/benchmarks/compare";
import { parseArcPrize, parseEpochArchive, type BenchmarkRow } from "@/lib/benchmarks/feeds";
import { readBenchmarks, staleNote, type BenchmarkData, type BenchmarkSourceState } from "@/lib/benchmarks/read";
import { trackedModels } from "@/lib/benchmarks/view";
import type { Database } from "@/lib/db";
import type { Model } from "@/lib/db/schema";
import type { ProviderLineup } from "@/lib/lineup/read";
import type { ListedModel } from "@/lib/model-catalog";
import { catalogListing, historyFor } from "@/lib/model-history";
import { byYear, dayOf, landmarks, timeline } from "@/lib/model-timeline";
import { knownTimeline } from "@/lib/model-timeline-read";
import { getProviderStyle } from "@/lib/provider-meta";
import { PROVIDERS, type Provider } from "@/lib/providers";
import { COMPACT, GROWTH, SPANS, WIDE, bestAt, dayAt, growsAt, newOn, openDays, pressedDay, records, season, seasonDays, seasonPlot, shortName, snap, spanFrom, spanHref, standing, valueOn, type Measured, type SeasonLab } from "@/lib/season";
import { measuredLabs, scoresById, scoresNote } from "@/lib/season-read";

const css = (file: string) => readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
/** The declarations of the first rule with exactly this selector. */
const rule = (sheet: string, selector: string) => {
  const found = sheet.match(new RegExp(`(?:^|[}\\n])\\s*${selector.replace(/[.:\-[\]()]/g, "\\$&")}\\s*\\{([^}]*)\\}`));
  assert.ok(found, `no rule for ${selector}`);
  return found[1];
};
const luminance = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4)).reduce((sum, c, i) => sum + c * [.2126, .7152, .0722][i], 0);
const contrast = (a: string, b: string) => { const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (high + .05) / (low + .05); };

test("a drag across the season drawing cannot leave its names in bright selection boxes", () => {
  const plot = rule(css("src/components/season/season.css"), ".season-plot");
  assert.match(plot, /(?:^|[;\s])user-select:\s*none/);
  assert.match(plot, /-webkit-user-select:\s*none/);
});

test("selected text stays dark on every page and can be read", () => {
  const [, back, ink] = rule(css("src/app/globals.css"), "::selection").match(/background:\s*(#[0-9a-f]{6});\s*color:\s*(#[0-9a-f]{6})/)!;
  assert.ok(luminance(back) < .15, `the selection box ${back} is bright`);
  assert.ok(contrast(back, ink) >= 4.5, `${ink} on ${back} is ${contrast(back, ink).toFixed(2)}`);
});

const NOW = new Date("2026-12-26T09:30:00Z"), TODAY = "2026-12-26";
const listed = (id: string, provider: Provider, displayName: string, releasedOn: string | null, status: string | null = null): ListedModel => ({ id, provider, displayName, releasedOn, status, capabilities: null, firstSeenAt: null, contextWindow: null, available: true, apiId: id });
const LISTED = [
  listed("one", "openai", "GPT-1", "2018-06-11"), listed("three", "openai", "GPT-3 (davinci)", "2020-06-11"), listed("four-32k", "openai", "GPT-4 32K", "2023-03-14"), listed("four", "openai", "GPT-4", "2023-03-14"),
  { ...listed("seven-latest", "openai", "GPT-7 Latest", "2026-06-01", "Alias of four"), aliasOf: "four" },
  listed("image", "openai", "GPT-Image-7", "2024-01-01"), listed("next", "openai", "GPT-Next", "2026-12-21", "Announced"), listed("four-1", "openai", "GPT-4.1", "2026-10-02"),
  listed("opus", "claude", "Claude 3 Opus", "2024-03-04"), listed("opus-4", "claude", "Claude Opus 4", "2025-05-22", "Retired Jan 5, 2026"), listed("late", "claude", "Claude 9", "2027-01-01"),
  listed("live", "gemini", "Gemini 3.5 Live", "2026-06"), listed("this-month", "gemini", "Gemini 4", "2026-12"), listed("twin-a", "gemini", "Twin", "2026-05-07"), listed("twin-b", "gemini", "Twin", "2026-03-03"), listed("no-date", "gemini", "Undated", null),
];
const KNOWN = timeline(LISTED, TODAY);
const measured = (name: string, on: string, score: number, more: Partial<Measured> = {}): Measured => ({ key: name, id: name, name, on, score, low: score - 3, high: score + 3, announced: false, ...more });
const LABS: SeasonLab[] = [
  { provider: "claude", label: "Claude", models: [measured("C1", "2023-07-11", 118), measured("C2", "2025-05-22", 145), measured("C2 mini", "2025-06-01", 131), measured("C3", "2026-12-20", 175)] },
  { provider: "openai", label: "OpenAI", models: [measured("O4", "2023-03-14", 123), measured("O5 small", "2026-07-09", 157), measured("O5", "2026-07-09", 164), measured("O6", "2026-12-10", 174.8), measured("Next", "2026-12-20", 177, { announced: true })] },
  { provider: "gemini", label: "Gemini", models: [measured("G tiny", "2024-02-21", 74), measured("G1", "2023-12-06", 115), measured("G2", "2026-11-18", 171)] },
];
const spanOf = (span: "days" | "year" | "all") => season(span, LABS, NOW);
const lab = <T extends { provider: Provider }>(labs: T[], provider: Provider) => labs.find((one) => one.provider === provider)!;

test("the list of models keeps what is missing apart and never dates the future", () => {
  assert.deepEqual(KNOWN.undated.map((model) => model.id), ["no-date"]);
  assert.equal(KNOWN.models.some((model) => model.id === "late"), false, "a planned date is not a release");
  assert.deepEqual(KNOWN.planned.map((model) => model.id), ["late"], "and still known");
  assert.deepEqual(KNOWN.models.slice(0, 2).map((model) => model.id), ["this-month", "next"], "newest first, and a month counts up to today");
  assert.deepEqual(KNOWN.models.filter((model) => model.id.startsWith("twin")).map((model) => model.name), ["Twin (twin-a)", "Twin (twin-b)"], "two models with one name can be told apart");
  assert.equal(dayOf("2026-06", TODAY), "2026-06-30");
  assert.equal(dayOf("2026-12", TODAY), TODAY);
});

test("years run without a gap and count only what was released", () => {
  const years = byYear(KNOWN.models, 2026);
  assert.deepEqual(years.map((year) => year.year), [2026, 2025, 2024, 2023, 2022, 2021, 2020, 2019, 2018]);
  assert.equal(years.find((year) => year.year === 2021)!.count, 0);
  assert.equal(years[0].count, 5, "the announced model and the alias are listed, not counted");
  assert.equal(years[0].days.flatMap((day) => day.models).length, 7);
});

test("landmarks are the first model of each number, found in the names", () => {
  assert.deepEqual(landmarks(KNOWN.models.filter((model) => model.provider === "openai")).map((mark) => [mark.name, mark.id]), [["GPT-1", "one"], ["GPT-3", "three"], ["GPT-4", "four"]]);
  assert.deepEqual(landmarks(KNOWN.models.filter((model) => model.provider === "claude")).map((mark) => mark.name), ["Claude 3", "Claude Opus 4"]);
  assert.deepEqual(landmarks([]), []);
});

test("each time span has its own address and an unknown one is the year", () => {
  assert.deepEqual(SPANS.map(spanHref), ["/?span=days", "/", "/?span=all"]);
  for (const span of SPANS) assert.equal(spanFrom(new URL(spanHref(span), "https://example.com").searchParams.get("span") ?? undefined), span);
  assert.equal(spanFrom("forever"), "year");
  assert.equal(spanFrom(["all", "days"]), "year");
});

test("a year holds 365 days up to today, and everything starts with the year of the first model", () => {
  const days = spanOf("days"), year = spanOf("year"), all = spanOf("all");
  assert.deepEqual([year.from, year.to, year.days, days.days], ["2025-12-27T00:00:00.000Z", "2026-12-27T00:00:00.000Z", 365, 90]);
  assert.equal(all.from, "2023-01-01T00:00:00.000Z");
  assert.deepEqual(year.labs.map((one) => one.records.map((model) => model.name)), [["C3"], ["O5", "O6"], ["G2"]]);
  assert.deepEqual(year.labs.map((one) => one.before?.name), ["C2", "O4", "G1"], "a stem begins with the best model from before the span, not with the last one");
});

test("a record is a released model that beat all before it: of several on one day the best, and never one that is only announced", () => {
  assert.deepEqual(records(LABS[1].models).map((model) => model.name), ["O4", "O5", "O6"]);
  assert.deepEqual(records(LABS[0].models).map((model) => model.name), ["C1", "C2", "C3"]);
  assert.deepEqual(records(LABS[2].models).map((model) => model.name), ["G1", "G2"], "a small model far below the others does not stretch the drawing");
  assert.deepEqual(records([measured("later", "2026-02-02", 150), measured("equal", "2026-03-03", 150)]).map((model) => model.name), ["later"]);
  for (const span of SPANS) { const { floor, top, labs } = spanOf(span); for (const one of labs) for (const model of [...one.records, ...(one.before ? [one.before] : [])]) assert.ok(model.score > floor && model.score < top, `${model.name} is outside the drawing`); }
});

test("the slider counts a model from its own day on, and the last day is today", () => {
  const days = seasonDays(spanOf("all")), four = lab(days.labs, "openai").records.find((model) => model.id === "O4")!;
  assert.equal(dayAt(days, four.v), "2023-03-14");
  assert.equal(dayAt(days, days.days), TODAY);
  assert.deepEqual([dayAt(days, 1), dayAt(days, 0)], ["2023-01-01", "2022-12-31"], "the left end is the evening before, not the first day twice");
  assert.equal(bestAt(lab(days.labs, "openai"), four.v)!.name, "O4");
  assert.equal(bestAt(lab(days.labs, "openai"), four.v - 1), null);
  const year = seasonDays(spanOf("year"));
  assert.deepEqual(year.labs.map((one) => bestAt(one, year.days)!.name), ["C3", "O6", "G2"]);
  assert.deepEqual(year.labs.map((one) => bestAt(one, 0)!.name), ["C2", "O4", "G1"]);
  const open = openDays(days);
  assert.equal(new Set(open).size, open.length);
  assert.equal(snap(four.v + 5, open, 7), four.v);
  assert.equal(snap(four.v + 9, open, 7), four.v + 9);
  assert.equal(snap(100, [], 7), 100);
});

test("the sentence calls scores level when they round to the same number", () => {
  assert.equal(standing([{ name: "O6", score: 174.8 }, { name: "G2", score: 171 }, { name: "C3", score: 175.1 }]), "C3 and O6 are level at 175, then G2 at 171.");
  assert.equal(standing([{ name: "A", score: 170 }, { name: "B", score: 164.2 }, { name: "C", score: 164.4 }], true), "A had the highest score, 170, then B and C at 164.");
  assert.equal(standing([{ name: "A", score: 170 }]), "A has the highest score, 170.");
  assert.equal(standing([]), "");
});

/** The corners of a line, and points between them close enough to see what it touches. */
const corners = (path: string) => [...path.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)].map((m) => ({ x: Number(m[1]), y: Number(m[2]) }));
function* walk(path: string) {
  const at = corners(path);
  for (let i = 1; i < at.length; i++) for (let t = 0; t <= 1; t += .01) yield { x: at[i - 1].x + t * (at[i].x - at[i - 1].x), y: at[i - 1].y + t * (at[i].y - at[i - 1].y) };
}

test("height is the score: a line passes through every record and never falls", () => {
  for (const size of [WIDE, COMPACT]) for (const span of SPANS) {
    const shown = spanOf(span), plot = seasonPlot(shown, size), height = (score: number) => plot.ground - ((score - shown.floor) / (shown.top - shown.floor)) * (plot.ground - size.top);
    for (const stem of plot.stems) {
      const points = [...walk(stem.path)];
      for (const mark of stem.marks) {
        assert.ok(Math.abs(mark.y - height(mark.score)) < .1, `${mark.name} stands at another score`);
        assert.ok(points.some((point) => Math.hypot(point.x - mark.x, point.y - mark.y) < 1), `the stem misses ${mark.name}`);
        if (mark.label) assert.ok(mark.label.x >= 0 && mark.label.x <= size.width && mark.label.y > 0 && mark.label.y < plot.ground, `${mark.name} stands outside the drawing`);
      }
      for (let i = 1; i < points.length; i++) assert.ok(points[i].y <= points[i - 1].y + .01, `the stem of ${stem.provider} falls`);
      assert.ok(Math.abs(points.at(-1)!.y - height(stem.best!.score)) < .1);
    }
    const ends = plot.stems.map((stem) => stem.labelY).sort((a, b) => a - b);
    if (size === WIDE) for (let i = 1; i < ends.length; i++) assert.ok(ends[i] - ends[i - 1] >= size.endGap - .1, "two labs at the right end touch");
    assert.equal(new Set(plot.ticks.map((tick) => tick.label)).size, plot.ticks.length);
    assert.ok(plot.levels.length >= 2 && plot.levels.every((level) => Math.abs(level.y - height(Number(level.label))) < .1));
  }
  assert.deepEqual(seasonPlot(spanOf("all"), WIDE).ticks.map((tick) => tick.label), ["2023", "2024", "2025", "2026"]);
});

/** The saved index and the saved catalog, as the live pages would match them on `today`. */
const CATALOG = JSON.parse(readFileSync("scripts/fixtures/model-history/catalog-2026-12-25.json", "utf8")) as { id: string; name: string; provider: Provider }[];
const EPOCH = parseEpochArchive(new Uint8Array(readFileSync("scripts/fixtures/benchmarks/epoch-2026-11-17.zip"))), INDEX = EPOCH.filter((row) => row.benchmark === "eci");
const onRecord = (stated = new Map<string, string>(), added: typeof CATALOG = []) => timeline(PROVIDERS.flatMap((provider) => catalogListing(provider, [...CATALOG, ...added].filter((model) => model.provider === provider).map((model) => ({ id: model.id, displayName: model.name, provider, contextWindow: null, firstSeenAt: null, capabilities: null }) as unknown as Model), stated, TODAY)), TODAY);
const REAL = onRecord(), REAL_LABS = measuredLabs(REAL, INDEX, NOW);

test("on every day a line stands at the best score the lab had on that day, and goes straight up on the day of a release", () => {
  for (const labs of [LABS, REAL_LABS]) for (const size of [WIDE, COMPACT]) for (const span of SPANS) {
    const shown = season(span, labs, NOW), plot = seasonPlot(shown, size), days = seasonDays(shown), perDay = (plot.right - plot.left) / shown.days;
    for (const stem of plot.stems) {
      const line = corners(stem.path), own = lab(days.labs, stem.provider);
      for (let i = 1; i < line.length; i++) assert.ok(line[i].x === line[i - 1].x || line[i].y === line[i - 1].y, `${stem.provider}: neither level nor upright`);
      for (let value = 0; value <= shown.days; value++) {
        // Where the slider cuts the drawing on that day: the last corner before it says how high the line is.
        const end = plot.left + value * perDay, at = line.filter((corner) => corner.x <= end + .001).at(-1), best = bestAt(own, value);
        assert.equal(at?.y ?? null, best && Math.round((plot.ground - ((best.score - shown.floor) / (shown.top - shown.floor)) * (plot.ground - size.top)) * 10) / 10, `${span}: ${stem.provider} on ${dayAt(days, value)}`);
      }
    }
  }
  // The day the review found: GPT-6 Astra came out on September 3, and the line of OpenAI stood at its score the day before.
  const days = seasonDays(season("all", REAL_LABS, NOW));
  assert.deepEqual(["2026-09-02", "2026-09-03"].map((day) => days.labs.slice(0, 2).map((one) => bestAt(one, valueOn(days, day))!.score)), [[167.09, 163.05], [167.09, 169.2]]);
});

test("no name stands on a stem or on another name, however many models come at once", () => {
  let seed = 7, named = 0, wanted = 0; const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const names = ["Claude Opus 5.6", "GPT-6.3 Astra", "Gemini Hydrogen", "Claude Fable 5.2", "GPT-6", "Gemini 3.5 Flash-Lite"], offered = new Set(names);
  for (let run = 0; run <= 40; run++) {
    // The last run is the real index, over all three spans.
    const labs = run === 40 ? REAL_LABS : (["claude", "openai", "gemini"] as const).map((provider) => ({ provider, label: provider, models: Array.from({ length: 3 + Math.floor(random() * 7) }, (_, n) => {
      const day = random() * 88; return measured(names[Math.floor(random() * names.length)], new Date(Date.parse("2026-09-29T00:00:00Z") + day * 86_400_000).toISOString().slice(0, 10), 150 + day / 5 + random() * 12, { key: `${provider}-${n}` });
    }) }));
    for (const size of [WIDE, COMPACT]) for (const span of run === 40 ? SPANS : (["days"] as const)) {
      // Every other run has models beside the lines too.
      const plot = seasonPlot(season(span, labs, NOW, run % 2 ? offered : undefined), size), all = plot.stems.flatMap((stem) => [...stem.marks, ...stem.others]), most = Math.floor((plot.right - plot.left) / size.share);
      const boxes = all.flatMap((mark) => { const half = (mark.label?.text.length ?? 0) * 3.1; return mark.label ? [{ name: mark.name, mark, x: mark.label.x + (mark.label.anchor === "end" ? -half : half), y: mark.label.y, half }] : []; });
      // One more for each lab whose line would have no name at all.
      const alone = plot.stems.filter((stem) => [...stem.marks, ...stem.others].filter((mark) => mark.label).length === 1).length;
      assert.ok(boxes.filter(({ mark }) => !mark.best && plot.stems.some((stem) => stem.marks.includes(mark))).length <= most + alone, "more names than a glance can take");
      for (const { name, mark, x, y, half } of boxes) {
        assert.ok(x - half > -4 && x + half < size.width && y > 5, `run ${run}: ${name} is cut off`);
        const lane = mark.label!.leader?.match(/^M[\d.-]+ [\d.-]+(?:H([\d.-]+))?V([\d.-]+)$/);
        assert.equal(!!mark.label!.leader, !!lane);
        if (!lane) continue;
        const at = mark.x + Number(lane[1] ?? 0), [low, high] = [mark.y, mark.y + Number(lane[2])].sort((a, b) => a - b);
        assert.ok(at > x - half - 6 && at < x + half + 6, `run ${run}: the thin line of ${name} misses its name`);
        for (const other of all) if (other !== mark) assert.ok(Math.abs(other.x - at) > 3 || other.y < low - 3 || other.y > high + 3, `run ${run}: the thin line of ${name} goes through ${other.name}`);
        for (const other of boxes) if (other.mark !== mark) assert.ok(Math.abs(other.x - at) > other.half || other.y < low - 4 || other.y > high + 4, `run ${run}: the thin line of ${name} goes through the name ${other.name}`);
      }
      if (size === WIDE) { named += boxes.filter(({ mark }) => !mark.best).length; wanted += Math.min(most, plot.stems.flatMap((stem) => stem.marks.filter((mark) => !mark.best)).length); }
      for (const [i, a] of boxes.entries()) {
        for (const b of boxes.slice(i + 1)) assert.ok(Math.abs(a.x - b.x) >= a.half + b.half - 1 || Math.abs(a.y - b.y) >= 10, `run ${run}: ${a.name} on ${b.name}`);
        for (const stem of plot.stems) for (const point of walk(stem.path)) assert.ok(Math.abs(point.x - a.x) > a.half - 2 || Math.abs(point.y - a.y) > 4.5, `run ${run}: ${a.name} on the stem of ${stem.provider}`);
        for (const mark of all) assert.ok(Math.abs(mark.x - a.x) > a.half + 2 || Math.abs(mark.y - a.y) > 9, `run ${run}: ${a.name} on the mark of ${mark.name}`);
      }
    }
  }
  // A name that finds no clear place is left out; the pointer, the slider and the list still have it.
  assert.ok(named / wanted > .5, `only ${named} names of ${wanted} possible ones`);
});

/** The end of 2026 as it was live when the owner missed two models: Opus 5.6 stood in the drawing without its name, Sonnet 5.6 not at all. */
const LATE: SeasonLab[] = [
  { provider: "claude", label: "Claude", models: [measured("Claude 2", "2023-07-11", 118), measured("Claude Opus 4.5", "2025-11-24", 151.3), measured("Claude Opus 4.6", "2026-02-05", 156), measured("Claude Fable 5", "2026-06-09", 163.7), measured("Claude Opus 5", "2026-07-24", 164.3), measured("Claude Sonnet 5.5", "2026-09-28", 166), measured("Claude Haiku 5.5", "2026-10-07", 160.1), measured("Claude Fable 5.2", "2026-11-09", 172.2), measured("Claude Opus 5.6", "2026-12-21", 174.7), measured("Claude Sonnet 5.6", "2026-12-21", 169)] },
  { provider: "openai", label: "OpenAI", models: [measured("GPT-4", "2023-03-14", 123), measured("GPT-5.2 Pro", "2025-12-11", 157.3), measured("GPT-5.5 Pro", "2026-04-24", 163.1), measured("GPT-6 Astra", "2026-09-03", 169.5), measured("GPT-6 Luna", "2026-09-22", 157), measured("GPT-6.1 Terra", "2026-10-26", 167.6), measured("GPT-6.2 Astra", "2026-11-17", 171.1), measured("GPT-6.2 Sol", "2026-11-17", 169.4), measured("GPT-6.3 Astra", "2026-12-11", 174.7), measured("GPT-Ada", "2026-12-21", 177, { announced: true })] },
  { provider: "gemini", label: "Gemini", models: [measured("Gemini 1.0", "2023-12-06", 115), measured("Gemini 3 Pro", "2025-11-18", 152.8), measured("Gemini 3.7 Flash", "2026-08-13", 158.4), measured("Gemini 4 Argon", "2026-10-13", 166.6), measured("Gemini Carbon", "2026-11-10", 169.7), measured("Gemini Hydrogen", "2026-11-12", 165.7), measured("Gemini Neon", "2026-11-18", 171), measured("Gemini Helium", "2026-12-18", 166.8)] },
];
const OFFERED = new Set(["Claude Fable 5.2", "Claude Opus 5.6", "Claude Sonnet 5.6", "Claude Haiku 5.5", "GPT-6.3 Astra", "GPT-6.2 Sol", "GPT-6.1 Terra", "GPT-6 Luna", "GPT-Ada", "Gemini Carbon", "Gemini Neon", "Gemini Helium", "Gemini Hydrogen"]);

test("the newest models are in the drawing with their names, also when they are not the best of their lab", () => {
  // The saved index ends in November. With what came later, at its real scores, the last days are as crowded as they were live.
  const later: Record<Provider, Measured[]> = {
    claude: [measured("Claude Opus 5.6", "2026-12-21", 174.7), measured("Claude Sonnet 5.6", "2026-12-21", 168.94)], openai: [measured("GPT-6.2 Astra", "2026-11-17", 171.04), measured("GPT-6.2 Sol", "2026-11-17", 169.33), measured("GPT-6.3 Astra", "2026-12-11", 174.66)],
    gemini: [measured("Gemini Carbon", "2026-11-10", 169.61), measured("Gemini Hydrogen", "2026-11-12", 165.63), measured("Gemini Neon", "2026-11-18", 170.89), measured("Gemini Helium", "2026-12-18", 166.72)],
  };
  const live = REAL_LABS.map((one) => ({ ...one, models: [...one.models.filter((model) => !later[one.provider].some((known) => known.name === model.name)), ...later[one.provider]] }));
  for (const labs of [LATE, live]) for (const size of [WIDE, COMPACT]) for (const span of SPANS) {
    const plot = seasonPlot(season(span, labs, NOW, OFFERED), size), named = plot.stems.flatMap((stem) => [...stem.marks, ...stem.others]).flatMap((mark) => mark.label?.text ?? []);
    for (const name of ["Opus 5.6", "Sonnet 5.6"]) assert.ok(named.includes(name), `${name} has no name over ${span}, ${size.width} wide: ${named}`);
    for (const stem of plot.stems) assert.ok([...stem.marks, ...stem.others].some((mark) => mark.label), `nothing says that this line is ${stem.label}'s over ${span}, ${size.width} wide: ${named}`);
    const height = (score: number, shown = season(span, labs, NOW, OFFERED)) => plot.ground - ((score - shown.floor) / (shown.top - shown.floor)) * (plot.ground - size.top);
    for (const mark of plot.stems.flatMap((stem) => stem.others)) assert.ok(Math.abs(mark.y - height(mark.score)) < .1 && !mark.best, `${mark.name} stands at another score`);
  }
});

test("where two labs are level, the line of the newer model lies on top, and the key has the colours of the lines", () => {
  const html = renderToStaticMarkup(createElement(SeasonChart, { season: season("year", LATE, NOW, OFFERED), note: null }));
  const stems = html.match(/<svg[^>]*class="season-stems"[\s\S]*?<\/svg>/)![0], colours = [...stems.matchAll(/--provider-accent:([^;"]+)/g)].map((hit) => hit[1]);
  const colour = (provider: Provider) => (getProviderStyle(provider) as Record<string, string>)["--provider-accent"];
  // Gemini Neon is from November, GPT-6.3 Astra from 11 and Claude Opus 5.6 from 21 December.
  assert.deepEqual(colours, (["gemini", "openai", "claude"] as const).map(colour));
  const sheet = css("src/components/season/season.css");
  assert.match(rule(sheet, ":is(.season-ends, .season-standing) .provider-dot"), /background: var\(--provider-accent\)/);
  // The cover begins above the drawing's own top edge: without a layer of its own the title is cut while the lines grow.
  assert.match(rule(sheet, ".season-scale"), /position: relative; z-index: 1/);
});

test("beside the lines stand only models a lab offers today: all of 90 days, else those of its newest day", () => {
  const beside = (span: "days" | "year" | "all", current?: Set<string>) => season(span, LATE, NOW, current).labs.map((one) => one.others.map((model) => model.name));
  assert.deepEqual(beside("days", OFFERED), [["Claude Haiku 5.5", "Claude Sonnet 5.6"], ["GPT-6.1 Terra", "GPT-6.2 Sol"], ["Gemini Hydrogen", "Gemini Helium"]], "none that is only announced, and none from before these days");
  for (const span of ["year", "all"] as const) assert.deepEqual(beside(span, OFFERED), [["Claude Sonnet 5.6"], ["GPT-6.2 Sol"], ["Gemini Helium"]]);
  assert.deepEqual(beside("days"), [[], [], []], "without a list of what is offered there is nothing beside the lines");
  const gone = new Set([...OFFERED].filter((name) => name !== "Claude Sonnet 5.6"));
  assert.deepEqual(beside("year", gone)[0], ["Claude Haiku 5.5"], "a model that is no longer offered leaves the drawing");
  const lines = (current?: Set<string>) => seasonPlot(season("year", LATE, NOW, current), WIDE).stems.map((stem) => stem.path);
  assert.deepEqual(lines(OFFERED), lines(), "the lines stay what they were: a lab's best");
});

test("pressing any point names the model that stands there, also beside the lines", () => {
  for (const span of SPANS) {
    const shown = season(span, LATE, NOW, OFFERED), days = seasonDays(shown), open = openDays(days);
    for (const { provider, records: lines, others } of shown.labs) for (const model of [...lines, ...others]) {
      const value = valueOn(days, model.on), here = newOn(days, value);
      assert.equal(snap(value, open, 7), value, `a press on ${model.name} lands on another day over ${span}`);
      assert.deepEqual(here.filter((one) => one.name === model.name).map((one) => [one.provider, one.best]), [[provider, lines.includes(model)]]);
      assert.deepEqual(here.map((one) => one.score), here.map((one) => one.score).sort((a, b) => b - a), "the best stands first");
    }
  }
  // The middle of a mark, and three pixels beside it, belong to that mark and not to the day before.
  for (const size of [WIDE, COMPACT]) for (const span of SPANS) {
    const shown = season(span, LATE, NOW, OFFERED), plot = seasonPlot(shown, size), days = seasonDays(shown), open = openDays(days), width = plot.right - plot.left, marks = plot.stems.flatMap((stem) => [...stem.marks, ...stem.others]);
    for (const mark of marks) for (const off of [-3, 0, 3]) {
      const x = mark.x + off, nearest = Math.min(...marks.map((one) => Math.abs(one.x - x))), value = pressedDay((x - plot.left) / width, days.days, open, 7 / width * days.days);
      if (value === days.days) continue;
      assert.ok(newOn(days, value).some((one) => Math.abs(marks.find((other) => other.name === one.name)!.x - x) < nearest + .11), `a press ${off} beside ${mark.name} opens ${dayAt(days, value)} over ${span}, ${size.width} wide`);
    }
  }
  assert.deepEqual([pressedDay(-1, 90, [], 1), pressedDay(0, 90, [1], 1), pressedDay(.5, 90, [], 1), pressedDay(1, 90, [90], 1), pressedDay(2, 90, [], 1)], [0, 1, 45, 90, 90]);
  const days = seasonDays(season("days", LATE, NOW, OFFERED)), on = (day: string) => newOn(days, valueOn(days, day)).map((model) => model.name);
  assert.deepEqual([on("2026-10-07"), on("2026-10-26"), on("2026-12-21")], [["Claude Haiku 5.5"], ["GPT-6.1 Terra"], ["Claude Opus 5.6", "Claude Sonnet 5.6"]]);
  assert.deepEqual(on("2026-12-20"), []);
  assert.equal(bestAt(days.labs[0], valueOn(days, "2026-10-07"))!.name, "Claude Sonnet 5.5", "a model beside the line leads nowhere");
});

test("only the lab's own name is left out in the drawing", () => {
  assert.deepEqual(["Claude Opus 5.6", "Claude 3 Opus", "GPT-6.3 Astra", "Gemini Neon"].map(shortName), ["Opus 5.6", "Claude 3 Opus", "GPT-6.3 Astra", "Gemini Neon"]);
});

const result = (model: string, organization: string, released: string | null, score: number, benchmark = "eci") => ({ benchmark, label: model, model, organization, released, score, low: null, high: null }) as unknown as BenchmarkRow;

test("a result becomes our model when its day says that it is that release, and keeps the publisher's name and day when not", () => {
  const rows = [
    result("GPT-4 (Mar 2023)", "OpenAI", "2023-03-15", 123), result("GPT-4.1", "OpenAI", "2026-09-30", 150), result("GPT-Next", "OpenAI", "2026-12-21", 177),
    result("Claude Opus 4", "Anthropic", "2025-05-22", 145), result("Claude 9", "Anthropic", "2027-01-01", 190), result("Claude Unlisted", "Anthropic", null, 100),
    result("Gemini 4", "Google", "2026-12-04", 170), result("Gemini 4", "Google", "2026-12-04", 55, "another"), result("Someone else", "A fourth lab", "2026-01-01", 160),
  ];
  const labs = measuredLabs(KNOWN, rows, NOW), openai = lab(labs, "openai").models;
  assert.deepEqual(labs.map((one) => one.models.length), [1, 3, 1], "other labs, other tests, the future and undated results are left out");
  assert.deepEqual(openai.map((model) => [model.name, model.id, model.on, model.announced]), [["GPT-4", "four", "2023-03-14", false], ["GPT-4.1", "four-1", "2026-10-02", false], ["GPT-Next", "next", "2026-12-21", true]]);
  assert.equal(lab(labs, "gemini").models[0].score, 170);
  // A later version is another release: it has no page here, and its score is not the score of the first.
  const later = result("GPT-4 (Nov 2024)", "OpenAI", "2024-11-01", 131), twice = measuredLabs(KNOWN, [later, ...rows], NOW);
  assert.deepEqual(lab(twice, "openai").models.filter((model) => model.name.startsWith("GPT-4 ") || model.id === "four").map((model) => [model.name, model.id, model.on]), [["GPT-4 (Nov 2024)", null, "2024-11-01"], ["GPT-4", "four", "2023-03-14"]]);
  assert.deepEqual([...scoresById(twice)].sort(), [["four", 123], ["four-1", 150], ["next", 177], ["opus-4", 145], ["this-month", 170]]);
  assert.equal(scoresById(measuredLabs(KNOWN, [later], NOW)).size, 0, "also when the first version was never measured");
  // Two results for one release: one of them is about another version, and nothing says which.
  assert.equal(scoresById(measuredLabs(KNOWN, [rows[0], result("GPT-4", "OpenAI", "2023-03-14", 99)], NOW)).size, 0);
  // A result under the ID of the stable version, dated like the preview of the same name, belongs to neither for certain.
  const stable = timeline([listed("gemini-7", "gemini", "Gemini 7", "2026-05-07"), listed("gemini-7-preview", "gemini", "Gemini 7", "2026-03-03")], TODAY);
  assert.deepEqual(lab(measuredLabs(stable, [result("Gemini 7", "Google", "2026-03-03", 150)], NOW), "gemini").models.map((model) => [model.id, model.on]), [[null, "2026-03-03"]]);
});

test("every pair the matcher makes in the saved index is one release", () => {
  const byId = new Map(REAL.models.map((model) => [model.id, model])), byLabel = new Map(INDEX.map((row) => [row.label, row]));
  const all = REAL_LABS.flatMap((one) => one.models), pairs = all.filter((model) => model.id).map((model) => ({ index: byLabel.get(model.key)!, ours: byId.get(model.id!)! }));
  assert.equal(all.length, INDEX.length, "no result is lost");
  assert.equal(new Set(pairs.map(({ ours }) => ours.id)).size, pairs.length, "one result each");
  // The day is the same, but for these. Anthropic's IDs hold the index's day; the others differ by the days between announcement and API.
  assert.deepEqual(pairs.filter(({ index, ours }) => index.released !== ours.on).map(({ index, ours }) => `${index.label} ${index.released}: ${ours.id} ${ours.on}`).sort(), [
    "Claude 3 Haiku 2024-03-07: claude-3-haiku-20240307 2024-03-13", "Claude 3 Opus 2024-02-29: claude-3-opus-20240229 2024-03-04", "Claude 3 Sonnet 2024-02-29: claude-3-sonnet-20240229 2024-03-04", "Claude 3.5 Haiku 2024-10-22: claude-3-5-haiku-20241022 2024-11-04",
    "GPT-5 Pro 2025-10-07: gpt-5-pro 2025-10-06", "GPT-5.5 2026-04-23: gpt-5.5 2026-04-24", "GPT-5.5 Pro 2026-04-23: gpt-5.5-pro 2026-04-24", "Gemma 2 27B 2024-06-24: gemma-2-27b-it 2024-06-27",
  ]);
  // The name is the same, but for these: a version named by its month, and a name that says more on one side.
  const plain = (name: string) => name.toLowerCase().replace(/[^a-z0-9.]/g, "");
  assert.deepEqual(pairs.filter(({ index, ours }) => plain(index.label) !== plain(ours.name)).map(({ index, ours }) => `${index.label}: ${ours.id}, ${ours.name}`).sort(), [
    "Claude 3.5 Sonnet (October 2024): claude-3-5-sonnet-20241022, Claude 3.5 Sonnet (Oct 2024)", "GPT-4 (Mar 2023): gpt-4, GPT-4", "GPT-4 Turbo (Apr 2024): gpt-4-turbo, GPT-4 Turbo", "GPT-4o (May 2024): gpt-4o, GPT-4o",
    "Gemini 1.5 Flash (May 2024): gemini-1.5-flash, Gemini 1.5 Flash", "Gemini 2.0 Flash (Feb 2025): gemini-2.0-flash, Gemini 2.0 Flash", "Gemini 2.0 Flash Thinking (Jan 2025): gemini-2.0-flash-thinking-exp-01-21, Gemini 2.0 Flash Thinking (experimental)", "Gemini 2.0 Pro: gemini-2.0-pro-exp-02-05, Gemini 2.0 Pro (experimental)",
    "Gemini 2.5 Flash (Jun 2025): gemini-2.5-flash, Gemini 2.5 Flash", "Gemini 4 Carbon: gemini-4-carbon, Gemini Carbon", "Gemma 4 31B IT: gemma-4-31b-it, Gemma 4 31B",
  ]);
  // Everything else keeps the publisher's own name and day, without a page.
  const alone = all.filter((model) => !model.id);
  assert.ok(alone.every((model) => model.name === model.key && model.on === byLabel.get(model.key)!.released));
  assert.deepEqual(alone.map((model) => model.name).sort(), [
    "Claude Instant", "GPT-3.5 Turbo (Jan 2024)", "GPT-3.5 Turbo (Jun 2023)", "GPT-3.5 Turbo (Nov 2023)", "GPT-4 (Jun 2023)", "GPT-4 Turbo (Nov 2023)", "GPT-4.5", "GPT-4o (Aug 2024)", "GPT-4o (Nov 2024)", "Gemini 1.5 Flash (Sep 2024)", "Gemini 1.5 Pro (May 2024)", "Gemini 1.5 Pro (Sept 2024)",
    "Gemini 2.5 Flash (Apr 2025)", "Gemini 2.5 Flash (May 2025)", "Gemini 2.5 Flash (Sep 2025)", "Gemini 2.5 Flash-Lite (Jun 2025)", "Gemini 2.5 Pro (Jun 2025)", "Gemini 2.5 Pro (Mar 2025)", "Gemini 2.5 Pro (May 2025)", "Gemini 3.1 Flash-Lite", "Gemma 2 9B", "Gemma 2B",
  ]);
  const scores = scoresById(REAL_LABS);
  assert.deepEqual(["claude-3-5-sonnet-20240620", "claude-3-5-sonnet-20241022", "gpt-4-turbo", "gemini-2.5-pro"].map((id) => scores.get(id)), [130, 133, 126, undefined]);
});

test("a model whose day has not come is recognised on any day the index gives it, and is nowhere in today's picture", () => {
  const known = onRecord(new Map([["claude-nova-6", "2026-12-27"]]), [{ id: "claude-nova-6", name: "Claude Nova 6", provider: "claude" }]);
  assert.deepEqual(known.planned.map((model) => model.id), ["claude-nova-6"]);
  for (const label of ["Claude Nova 6", "claude-nova-6", "Claude Nova 6 (Nov 2026)"]) for (const released of ["2026-12-24", "2026-11-02", "2026-12-27"]) {
    const labs = measuredLabs(known, [...INDEX, result(label, "Anthropic", released, 199)], NOW);
    assert.deepEqual(labs, measuredLabs(known, INDEX, NOW), `${label}, ${released}`);
  }
  // On its day it is there.
  const next = new Date("2026-12-27T00:10:00Z"), open = timeline([listed("claude-nova-6", "claude", "Claude Nova 6", "2026-12-27")], "2026-12-27");
  assert.deepEqual(records(lab(measuredLabs(open, [result("Claude Nova 6", "Anthropic", "2026-12-24", 199)], next), "claude").models).map((model) => [model.id, model.on]), [["claude-nova-6", "2026-12-27"]]);
  // One that was only announced never becomes a record, also when the index dates it weeks later.
  for (const released of ["2026-12-21", "2026-12-26"]) assert.deepEqual(records(lab(measuredLabs(KNOWN, [result("GPT-Next", "OpenAI", released, 199)], NOW), "openai").models), [], released);
});

test("an exact ID and a name with an addition lead to a model that is not out yet, never to its preview", () => {
  // The preview came out on the 24th under the name of the model that is planned for the 27th.
  const nova = [listed("nova-preview", "openai", "Nova", "2026-12-24"), listed("nova", "openai", "Nova", "2026-12-27"), listed("ada", "openai", "GPT-Ada", "2026-12-21", "Announced")], known = timeline(nova, TODAY);
  for (const label of ["nova", "Nova", "Nova (max)", "Nova (Dec 2026)", "GPT-Ada (preview)", "GPT-Ada (2026-12-21)", "ada (max) (preview)", "GPT-Ada (preview) ", "GPT-Ada [preview]"]) for (const released of ["2026-12-21", "2026-12-25"]) {
    const labs = measuredLabs(known, [result("GPT-Old", "OpenAI", "2026-01-01", 120), result(label, "OpenAI", released, 199)], NOW);
    assert.deepEqual(records(lab(labs, "openai").models).map((model) => model.name), ["GPT-Old"], `${label}, ${released}`);
    assert.equal(scoresById(labs).size, 0, `${label}, ${released}`);
  }
  // What is certainly the released one stays: its own ID, in any spelling, on its own day.
  for (const label of ["nova-preview", "Nova (Preview)"]) assert.deepEqual([...scoresById(measuredLabs(known, [result(label, "OpenAI", "2026-12-24", 150)], NOW))], [["nova-preview", 150]], label);
});

const ARC = JSON.parse(readFileSync("scripts/fixtures/benchmarks/arcprize-2026-11-17.json", "utf8")) as { evaluations: unknown[]; models: unknown[] };
const ALL_ROWS = [...EPOCH, ...parseArcPrize(JSON.stringify(ARC.evaluations), JSON.stringify(ARC.models))];
const compared = (rows: BenchmarkRow[]) => trackedModels(CATALOG.map((model) => ({ ...model, firstSeenAt: "" })), null, rows, TODAY).byModel;

test("without a day no model gets the score, whatever the catalog holds", () => {
  const without = (label: string) => INDEX.map((row) => (row.label === label ? { ...row, released: null } : row)), scores = (rows: BenchmarkRow[]) => [...compared(rows)].flatMap(([id, own]) => own.filter((row) => row.benchmark === "eci").map((row) => [id, Math.round(row.score)] as const)).sort();
  const all = scores(INDEX);
  // The preview and the stable model share this name, and the name is the ID of the stable one.
  assert.deepEqual(scores(without("Gemini 3.1 Flash-Lite")), all);
  assert.deepEqual(scores(without("GPT-5.5")), all.filter(([id]) => id !== "gpt-5.5"));
  // The catalog may have dropped the preview: the stable model still does not get its score.
  const alone = CATALOG.filter(({ id }) => id !== "gemini-3.1-flash-lite-preview").map((model) => ({ ...model, firstSeenAt: "" }));
  assert.equal(alone.length, CATALOG.length - 1);
  for (const rows of [INDEX, without("Gemini 3.1 Flash-Lite")]) assert.equal(trackedModels(alone, null, rows, TODAY).byModel.has("gemini-3.1-flash-lite"), false);
  assert.deepEqual(scores([...INDEX, result("GPT-5.5", "OpenAI", null, 199)]), all, "the one with the day stands");
  for (const rows of [without("Gemini 3.1 Flash-Lite"), without("GPT-5.5"), [...INDEX, result("GPT-5.5", "OpenAI", null, 199)]]) assert.deepEqual([...scoresById(measuredLabs(REAL, rows, NOW))].sort(), scores(rows), "the chart and the history say the same");
});

test("a model that so far only the lineup lists counts on every page", () => {
  const view = (...models: [id: string, releasedOn: string][]) => [{ provider: "openai", flagship: null, others: [] }, ...models.map(([id, releasedOn]) => ({ provider: "openai", flagship: { id, name: "Nova", provider: "openai", values: { availability: { releasedOn } } }, others: [] }))] as unknown as Parameters<typeof trackedModels>[1];
  const catalog = [{ id: "nova-preview", name: "Nova", provider: "openai" as const, firstSeenAt: "" }], lineup = view(["nova-preview", "2026-12-24"], ["nova", "2026-12-27"]);
  const known = knownTimeline(catalog, lineup, TODAY);
  assert.deepEqual([known.planned.map(({ id }) => id), known.models.some(({ id }) => id === "nova-preview")], [["nova"], true]);
  for (const [label, released] of [["Nova", "2026-12-25"], ["Nova", "2026-12-21"], ["Nova", "2026-12-27"], ["nova-preview", "2026-12-24"], ["Nova", null]] as const) {
    const rows = [result(label, "OpenAI", released, 199)], ids = [...trackedModels(catalog, lineup, rows, TODAY).byModel.keys()];
    assert.deepEqual([...scoresById(measuredLabs(known, rows, NOW)).keys()], ids.filter((id) => id !== "nova"), `${label} ${released}`);
    assert.deepEqual(ids, label === "nova-preview" ? ["nova-preview"] : released && released > "2026-12-24" ? ["nova"] : [], `${label} ${released}`);
  }
});

test("Compare and the model pages give each model the index score the history gives it", () => {
  const byModel = compared(ALL_ROWS), index = [...byModel].flatMap(([id]) => { const { primary, others } = benchmarkCell("eci", id, byModel.get(id)); assert.equal(others.length, 0, id); return primary ? [[id, Math.round(primary.score)] as const] : []; });
  assert.deepEqual(index.sort(), [...scoresById(REAL_LABS)].sort());
  assert.equal(byModel.get("gemini-3.1-flash-lite")!.some((row) => row.benchmark === "eci"), false, "the index dates it like the preview");
  // The day a lineup states counts here too, so a preview never gets the score of the model that is planned under its name.
  const lineup = [["nova-preview", "2026-12-24"], ["nova", "2026-12-27"]].map(([id, releasedOn]) => ({ id, name: "Nova", provider: "openai", values: { availability: { releasedOn } } }));
  const planned = (released: string) => [...trackedModels([], [{ provider: "openai", flagship: lineup[0], others: [lineup[1]] }] as unknown as Parameters<typeof trackedModels>[1], [result("Nova", "OpenAI", released, 199)], TODAY).byModel.keys()];
  assert.deepEqual([planned("2026-12-25"), planned("2026-11-02")], [["nova"], []]);
  // A model whose day nobody recorded yet, and a result without a day, are matched to nothing.
  const [named, undated] = [compared([result("GPT-4o Transcribe Diarize", "OpenAI", "2026-01-01", 99)]), compared([result("GPT-5.5", "OpenAI", null, 160)])];
  assert.deepEqual([[...named.keys()], [...undated.keys()]], [[], []]);
});

test("a tester's ID says the version by itself, whatever day stands beside it", () => {
  const byModel = compared(ALL_ROWS), days = [...byModel].flatMap(([id, rows]) => rows.filter((row) => row.benchmark !== "eci" && row.released && Math.abs(Date.parse(row.released) - Date.parse(historyFor(id)!.released!)) > 3 * 86_400_000 && !id.endsWith(row.released.replaceAll("-", ""))).map((row) => `${row.benchmark} ${row.model} ${row.released}: ${id} ${historyFor(id)!.released}`));
  // Epoch gives the day a model was first shown: its GPQA runs of this ID are from August, long after the preview was shut down. ARC Prize gives a later day.
  assert.deepEqual([...new Set(days)].sort(), [
    "arc_agi_2 opus-4-8 2026-06-01: claude-opus-4-8 2026-05-28", "arc_agi_3 gemini-3-1-pro-preview 2026-03-05: gemini-3.1-pro-preview 2026-02-19", "arc_agi_3 opus-4-8 2026-06-01: claude-opus-4-8 2026-05-28",
    "critpt gemini-3.1-flash-lite 2026-03-03: gemini-3.1-flash-lite 2026-05-07", "gpqa_diamond gemini-3.1-flash-lite 2026-03-03: gemini-3.1-flash-lite 2026-05-07", "vending_bench_2 gpt-5.3-codex 2026-02-05: gpt-5.3-codex 2026-02-24",
  ]);
});

/** What the tracker holds of the index, in one of its states. */
const held = (values: Partial<BenchmarkSourceState> = {}, rows: BenchmarkRow[] = INDEX): BenchmarkData => ({ unavailable: false, rows, sources: [{ source: "benchmarks_epoch", rowCount: rows.length, verifiedAt: null, publishedAt: null, error: null, status: "current", ...values }, { source: "benchmarks_arcprize", rowCount: 1, verifiedAt: null, publishedAt: null, error: "down", status: "failed" }] });
const GONE = "The performance scores are temporarily unavailable.", OLD = "Scores last checked 25 Dec 2026.";

test("old scores are called old, and scores that could not be read are called unavailable", () => {
  assert.equal(scoresNote(held()), null, "another source that failed says nothing about the index");
  for (const status of ["stale", "failed"] as const) {
    assert.equal(scoresNote(held({ status, verifiedAt: "2026-12-25T05:48:00Z" })), OLD);
    assert.equal(scoresNote(held({ status })), "These scores may be out of date.");
  }
  assert.equal(scoresNote({ rows: [], sources: [], unavailable: true }), GONE);
  assert.equal(scoresNote(held({ status: "missing" }, [])), GONE);
  assert.equal(scoresNote({ rows: [], sources: [], unavailable: false }), null, "nothing collected yet is not a failure");
  const chart = (note: string | null) => renderToStaticMarkup(createElement(SeasonChart, { season: season("year", REAL_LABS, NOW), note }));
  assert.ok(chart(OLD).includes(`<strong> ${OLD}</strong>`) && !chart(null).includes("<strong>"));
});

test("the history explains only marks that are there", () => {
  const lineup = (provider: Provider, id: string, discoveredAt = `${TODAY}T08:00:00Z`): ProviderLineup => ({ provider, discoveredAt, error: null, entries: [{ model: { id } as ProviderLineup["entries"][number]["model"], profile: null, flagship: true }] });
  const all = [lineup("claude", "claude-fable-5-2"), lineup("openai", "gpt-6.3-astra"), lineup("gemini", "gemini-4-carbon")];
  const words = (lineups: ProviderLineup[] | null, scores = { byId: scoresById(REAL_LABS), note: null as string | null }, models = REAL.models) => {
    const html = renderToStaticMarkup(createElement(ModelYears, { years: byYear(models, 2026), scores, lineups, today: TODAY }));
    return { text: html.match(/<p class="history-rings">(.*?)<\/p>/)![1].replace(/<[^>]+>/g, ""), rings: html.match(/class="is-ringed"/g)!.length, numbers: html.match(/history-score/g)?.length ?? 0 };
  };
  const whole = words(all);
  assert.match(whole.text, /^A ring marks the first of a new number, and today’s flagships\. A number after a name is its performance/);
  assert.equal(whole.numbers, scoresById(REAL_LABS).size);
  assert.match(words(null).text, /^A ring marks the first of a new number\. A number/);
  assert.ok(words(null).rings < whole.rings);
  assert.match(words([all[0], { ...all[1], entries: [] }, all[2]]).text, /number, and today’s flagships of Claude and Gemini\. A/);
  assert.match(words([all[1]], undefined, REAL.models.filter((model) => model.provider === "openai")).text, /number, and today’s flagships\. A/, "one lab chosen");
  // An older check says when it was made, not that these were the flagships then: one of them may be newer than the check of another lab.
  const old = [lineup("claude", "claude-fable-5-2", "2026-12-24T08:00:00Z"), lineup("openai", "gpt-6.3-astra", "2026-12-24T09:00:00Z"), lineup("gemini", "gemini-4-carbon", "2026-12-24T09:00:00Z")];
  assert.match(words(old).text, /number, and the flagships, last checked 24 Dec 2026\. A/);
  assert.match(words([old[0], all[1], all[2]]).text, /number, and the flagships, last checked 24 Dec 2026 or later\. A/);
  assert.match(words(old.slice(0, 2)).text, /number, and the flagships of Claude and OpenAI, last checked 24 Dec 2026\. A/);
  assert.deepEqual(words(all, { byId: new Map(), note: GONE }), { text: `A ring marks the first of a new number, and today’s flagships. ${GONE}`, rings: whole.rings, numbers: 0 });
  assert.ok(words(all, { byId: scoresById(REAL_LABS), note: OLD }).text.endsWith(` ${OLD}`));
});

test("one bad stored row costs neither the page nor the other rows", async () => {
  const snapshot = (rows: unknown) => ({ source: "benchmarks_epoch", rows, contentHash: "x", rowCount: 1, etag: null, publishedAt: NOW, verifiedAt: NOW, attemptedAt: NOW, error: null });
  const read = (rows: unknown) => readBenchmarks({ execute: async () => ({ rows: [{ ready: true }] }), select: () => ({ from: async () => [snapshot(rows)] }) } as unknown as Database, NOW.getTime());
  const impossible = { ...INDEX[0], label: "GPT-Odd", model: "GPT-Odd", organization: "OpenAI", score: 250, low: null, high: null, interval: null, released: "2025-13-01" };
  const dated = await read([...INDEX, impossible]);
  assert.deepEqual([dated.rows.length, dated.rows.at(-1)!.released, dated.rows.at(-1)!.score, dated.sources[0].status], [INDEX.length + 1, null, 250, "current"], "the score stands, without its day");
  for (const span of SPANS) assert.doesNotThrow(() => season(span, measuredLabs(REAL, dated.rows, NOW), NOW));
  const broken = await read([...INDEX, { benchmark: "eci", score: "high" }]);
  assert.deepEqual([broken.rows.length, broken.sources[0].status], [INDEX.length, "failed"]);
  // What the feeds would refuse is refused here too: a score outside its benchmark's range, and an address that is no web address.
  const [index, percent, dollars] = ["eci", "gpqa_diamond", "vending_bench_2"].map((key) => EPOCH.find((row) => row.benchmark === key)!);
  for (const bad of [{ ...index, score: 1e12 }, { ...index, score: -1 }, { ...percent, score: 100.5 }, { ...dollars, score: 1e8 }, { ...index, url: "data:text/plain,example" }, { ...index, url: "javascript:alert(1)" }]) {
    const { rows, sources } = await read([...EPOCH, bad]);
    assert.deepEqual([rows.length, sources[0].status], [EPOCH.length, "failed"], `${bad.benchmark} ${bad.score} ${bad.url}`);
    for (const span of SPANS) assert.doesNotThrow(() => seasonPlot(season(span, measuredLabs(REAL, rows, NOW), NOW), WIDE));
  }
  for (const nothing of [null, {}, []]) assert.deepEqual([(await read(nothing)).rows, (await read(nothing)).sources[0].status], [[], "missing"]);
  // Results that are there but cannot be read are not "none yet".
  const unread = await read([{}]);
  assert.deepEqual([unread.rows, unread.sources[0].status, unread.unavailable, scoresNote(unread)], [[], "failed", true, GONE]);
  assert.deepEqual([(await read([])).unavailable, broken.unavailable], [false, false]);
  assert.match(staleNote(unread.sources)!, /cannot be shown right now\.$/);
  assert.match(staleNote((await read([])).sources)!, /No results from it have been accepted yet\.$/);
});

test("the way back leads to the day that was chosen, not to the same number of days", () => {
  const on = (now: string) => seasonDays(season("year", REAL_LABS, new Date(now))), before = on("2026-12-31T23:50:00Z"), after = on("2027-01-01T00:10:00Z");
  const chosen = valueOn(before, "2026-12-26");
  assert.deepEqual([dayAt(before, chosen), dayAt(after, chosen), dayAt(after, valueOn(after, dayAt(before, chosen)))], ["2026-12-26", "2026-12-27", "2026-12-26"]);
  for (let value = 0; value <= before.days; value++) assert.equal(valueOn(before, dayAt(before, value)), value);
  assert.deepEqual([valueOn(after, "2020-01-01"), valueOn(after, "2030-01-01")], [0, after.days], "a day outside the drawing is its nearest end");
  const slider = readFileSync("src/components/season/season-time.tsx", "utf8");
  assert.ok(slider.includes("keep(span, value === days ? null : dayAt(season, value))") && slider.includes("valueOn({ from, days }, kept)"));
});

test("without JavaScript no slider, and a menu link that opens the menu in the page", () => {
  assert.match(css("src/components/season/season.css"), /@media \(scripting: none\) \{[^@]*\.season-time \.slider input \{ visibility: hidden; \}/);
  const [, plain] = css("src/app/globals.css").match(/@media \(scripting: none\) \{([\s\S]*?)\n\}/)!, header = readFileSync("src/components/header.tsx", "utf8");
  for (const part of ["button.icon-button { display: none; }", "a.icon-button { display: inline-flex; }", ".mobile-dialog:target { display: block;"]) assert.ok(plain.includes(part), part);
  assert.match(rule(css("src/app/globals.css"), "a.icon-button"), /display: none/);
  assert.ok(header.includes('<a href="#mobile-nav" className="icon-button" aria-label="Open menu">') && header.includes('id="mobile-nav"'));
});

test("on a past day neither a mark nor a name from later is shown", () => {
  const sheet = css("src/components/season/season.css"), shown = "clamp(0, (var(--t) - var(--at)) * var(--days) * 100 + .5, 1)";
  assert.ok(rule(sheet, ".season[data-held] .season-bud").includes(`scale: ${shown}`));
  assert.ok(sheet.includes(`.season[data-held] :is(.season-leader, .season-parts text) { opacity: ${shown}; }`));
});

test("each mark opens when the growing stems reach it, by the easing the style sheet uses", () => {
  const sheet = css("src/components/season/season.css");
  assert.ok(sheet.includes(`season-grow var(--grow) cubic-bezier(${GROWTH.map((n) => String(n).replace(/^0/, "")).join(", ")}) var(--wait) backwards`));
  assert.ok(sheet.includes("calc(var(--wait) + var(--when) * var(--grow)) backwards"));
  assert.deepEqual([growsAt(0), growsAt(1)], [0, 1]);
  assert.equal(growsAt(0.51875), 0.369); // the curve halfway, by hand: x 0.36875, y 0.51875
  for (let t = 0; t < 1; t += 0.05) assert.ok(growsAt(t + 0.05) >= growsAt(t));
});

test("the graphics card alone moves the drawing: a box that grows is cut on whole pixels, and that looks like a stutter", () => {
  const sheet = css("src/components/season/season.css");
  assert.match(sheet, /@keyframes season-grow \{ from \{ transform: none; \} \}/);
  assert.ok(rule(sheet, ".season-cover").includes("transform: translateX(calc(var(--t) * 100%))"), "at rest the cover has left the drawing, and the slider moves it by the same rule");
  assert.doesNotMatch(sheet, /@property/, "a number the style sheet animates is worked out on the page's own thread");
  // The moving edge lies within the cover's picture: only so can it stand between two pixels.
  assert.ok(rule(sheet, ".season-cover").includes("border-left: 1px solid transparent") && rule(sheet, ".season-cover").includes("padding-box"));
  // The scale lies on the cover, or its lines would grow too. Twice: the wide and the compact drawing.
  const html = renderToStaticMarkup(createElement(SeasonChart, { season: season("year", REAL_LABS, NOW), note: null }));
  assert.equal(html.match(/<div class="season-cover"><\/div><\/div><ol class="season-levels"/g)?.length, 2);
});

test("no mark is waiting for a script: before it opens it is not drawn, and after it the plain rules hold", () => {
  const sheet = css("src/components/season/season.css");
  assert.match(sheet, /@keyframes season-open \{ from \{ scale: 0; \} \}/);
  assert.match(sheet, /@keyframes season-name \{ from \{ opacity: 0; \} \}/);
  // Colours come from flat provider tones, never from a filter or a blend that could be missing on a first paint.
  assert.doesNotMatch(sheet, /filter:|mix-blend-mode|brightness\(|gradient\(/);
});
