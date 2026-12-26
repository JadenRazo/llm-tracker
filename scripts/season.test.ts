import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { BenchmarkRow } from "@/lib/benchmarks/feeds";
import type { ListedModel } from "@/lib/model-catalog";
import { byYear, dayOf, landmarks, timeline } from "@/lib/model-timeline";
import type { Provider } from "@/lib/providers";
import { COMPACT, GROWTH, SPANS, WIDE, bestAt, dayAt, growsAt, openDays, records, season, seasonDays, seasonPlot, snap, spanFrom, spanHref, standing, type Measured, type SeasonLab } from "@/lib/season";
import { measuredLabs, scoresById } from "@/lib/season-read";

const css = (file: string) => readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
/** The declarations of the first rule with exactly this selector. */
const rule = (sheet: string, selector: string) => {
  const found = sheet.match(new RegExp(`(?:^|[}\\n])\\s*${selector.replace(/[.:\-[\]]/g, "\\$&")}\\s*\\{([^}]*)\\}`));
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
const measured = (name: string, on: string, score: number, more: Partial<Measured> = {}): Measured => ({ key: name, id: name, name, on, score, low: score - 3, high: score + 3, current: false, announced: false, ...more });
const LABS: SeasonLab[] = [
  { provider: "claude", label: "Claude", models: [measured("C1", "2023-07-11", 118), measured("C2", "2025-05-22", 145), measured("C2 mini", "2025-06-01", 131), measured("C3", "2026-12-20", 175, { current: true })] },
  { provider: "openai", label: "OpenAI", models: [measured("O4", "2023-03-14", 123), measured("O5 small", "2026-07-09", 157), measured("O5", "2026-07-09", 164), measured("O6", "2026-12-10", 174.8, { current: true }), measured("Next", "2026-12-20", 177, { announced: true })] },
  { provider: "gemini", label: "Gemini", models: [measured("G tiny", "2024-02-21", 74), measured("G1", "2023-12-06", 115), measured("G2", "2026-11-18", 171, { current: true })] },
];
const spanOf = (span: "days" | "year" | "all") => season(span, LABS, NOW);
const lab = <T extends { provider: Provider }>(labs: T[], provider: Provider) => labs.find((one) => one.provider === provider)!;

test("the list of models keeps what is missing apart and never dates the future", () => {
  assert.deepEqual(KNOWN.undated.map((model) => model.id), ["no-date"]);
  assert.equal(KNOWN.models.some((model) => model.id === "late"), false, "a planned date is not a release");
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

/** Points along a stem, close enough to see where it goes. */
function* walk(path: string) {
  const n = [...path.matchAll(/-?[\d.]+/g)].map(Number); let [x, y] = n;
  for (let k = 2; k < n.length; k += 6) {
    const [ax, ay, bx, by, ex, ey] = n.slice(k, k + 6);
    for (let t = 0; t <= 1; t += .02) { const u = 1 - t; yield { x: u ** 3 * x + 3 * u * u * t * ax + 3 * u * t * t * bx + t ** 3 * ex, y: u ** 3 * y + 3 * u * u * t * ay + 3 * u * t * t * by + t ** 3 * ey }; }
    [x, y] = [ex, ey];
  }
}

test("height is the score: a stem passes through every record, never falls and is flat until shortly before the next", () => {
  for (const size of [WIDE, COMPACT]) for (const span of SPANS) {
    const shown = spanOf(span), plot = seasonPlot(shown, size), height = (score: number) => plot.ground - ((score - shown.floor) / (shown.top - shown.floor)) * (plot.ground - size.top);
    for (const stem of plot.stems) {
      const points = [...walk(stem.path)];
      for (const mark of stem.marks) {
        assert.ok(Math.abs(mark.y - height(mark.score)) < .1, `${mark.name} stands at another score`);
        assert.ok(points.some((point) => Math.hypot(point.x - mark.x, point.y - mark.y) < 1), `the stem misses ${mark.name}`);
        if (mark.label) assert.ok(mark.label.x >= 0 && mark.label.x <= size.width && mark.label.y > 0 && mark.label.y < plot.ground, `${mark.name} stands outside the drawing`);
        // The best of a lab has its name beside or below the drawing, so it is not written twice.
        if (mark.best) assert.equal(mark.label, null);
      }
      for (let i = 1; i < points.length; i++) assert.ok(points[i].y <= points[i - 1].y + .01, `the stem of ${stem.provider} falls`);
      assert.ok(Math.abs(points.at(-1)!.y - height(stem.best!.score)) < .1);
    }
    const c3 = lab(plot.stems, "claude").marks.find((mark) => mark.name === "C3")!, early = [...walk(lab(plot.stems, "claude").path)].filter((point) => point.x < c3.x - (plot.right - plot.left) * .035);
    assert.ok(early.every((point) => point.y > c3.y + 20), "the stem rises long before the release");
    const ends = plot.stems.map((stem) => stem.labelY).sort((a, b) => a - b);
    if (size === WIDE) for (let i = 1; i < ends.length; i++) assert.ok(ends[i] - ends[i - 1] >= size.endGap - .1, "two labs at the right end touch");
    assert.equal(new Set(plot.ticks.map((tick) => tick.label)).size, plot.ticks.length);
    assert.ok(plot.levels.length >= 2 && plot.levels.every((level) => Math.abs(level.y - height(Number(level.label))) < .1));
  }
  assert.deepEqual(seasonPlot(spanOf("all"), WIDE).ticks.map((tick) => tick.label), ["2023", "2024", "2025", "2026"]);
});

test("no name stands on a stem or on another name, however many models come at once", () => {
  let seed = 7, named = 0, wanted = 0; const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const names = ["Claude Opus 5.6", "GPT-6.3 Astra", "Gemini Hydrogen", "Claude Fable 5.2", "GPT-6", "Gemini 3.5 Flash-Lite"];
  for (let run = 0; run < 40; run++) {
    const labs = (["claude", "openai", "gemini"] as const).map((provider) => ({ provider, label: provider, models: Array.from({ length: 3 + Math.floor(random() * 7) }, (_, n) => {
      const day = random() * 88; return measured(names[Math.floor(random() * names.length)], new Date(Date.parse("2026-09-29T00:00:00Z") + day * 86_400_000).toISOString().slice(0, 10), 150 + day / 5 + random() * 12, { key: `${provider}-${n}`, current: n < 4 });
    }) }));
    for (const size of [WIDE, COMPACT]) {
      const plot = seasonPlot(season("days", labs, NOW), size), boxes = plot.stems.flatMap((stem) => stem.marks.flatMap((mark) => { const half = mark.name.length * 3.1; return mark.label ? [{ name: mark.name, x: mark.label.x + (mark.label.anchor === "end" ? -half : half), y: mark.label.y, half }] : []; })), most = Math.floor((plot.right - plot.left) / size.share);
      assert.ok(boxes.length <= most, "more names than a glance can take");
      if (size === WIDE) { named += boxes.length; wanted += Math.min(most, plot.stems.flatMap((stem) => stem.marks.filter((mark) => !mark.best)).length); }
      for (const [i, a] of boxes.entries()) {
        for (const b of boxes.slice(i + 1)) assert.ok(Math.abs(a.x - b.x) >= a.half + b.half - 1 || Math.abs(a.y - b.y) >= 10, `run ${run}: ${a.name} on ${b.name}`);
        for (const stem of plot.stems) for (const point of walk(stem.path)) assert.ok(Math.abs(point.x - a.x) > a.half - 2 || Math.abs(point.y - a.y) > 4.5, `run ${run}: ${a.name} on the stem of ${stem.provider}`);
      }
    }
  }
  // A name that finds no clear place is left out; the pointer, the slider and the list still have it.
  assert.ok(named / wanted > .5, `only ${named} names of ${wanted} possible ones`);
});

const result = (model: string, organization: string, released: string | null, score: number, benchmark = "eci") => ({ benchmark, label: model, model, organization, released, score, low: null, high: null }) as unknown as BenchmarkRow;

test("a result becomes a model with our own day and page where we have one, and the publisher's day where not", () => {
  const rows = [
    result("GPT-4 (Mar 2023)", "OpenAI", "2023-03-15", 123), result("GPT-4.1", "OpenAI", "2026-09-30", 150), result("GPT-Next", "OpenAI", "2026-12-21", 177),
    result("Claude Opus 4", "Anthropic", "2025-05-22", 145), result("Claude 9", "Anthropic", "2027-01-01", 190), result("Claude Unlisted", "Anthropic", null, 100),
    result("Gemini 4", "Google", "2026-12-04", 170), result("Gemini 4", "Google", "2026-12-04", 55, "another"), result("Someone else", "A fourth lab", "2026-01-01", 160),
  ];
  const labs = measuredLabs(KNOWN, rows, new Set(["four-1", "this-month"]), NOW), openai = lab(labs, "openai").models;
  assert.deepEqual(labs.map((one) => one.models.length), [1, 3, 1], "other labs, other tests, the future and undated results are left out");
  assert.deepEqual(openai.map((model) => [model.name, model.id, model.on, model.current, model.announced]), [["GPT-4", "four", "2023-03-15", false, false], ["GPT-4.1", "four-1", "2026-10-02", true, false], ["GPT-Next", "next", "2026-12-21", false, true]]);
  assert.equal(lab(labs, "gemini").models[0].score, 170);
  // A later version of a model leads to the page of the first, and does not change the score shown for it.
  const twice = measuredLabs(KNOWN, [...rows, result("GPT-4 (Nov 2024)", "OpenAI", "2024-11-01", 131)], new Set(), NOW), four = lab(twice, "openai").models.filter((model) => model.id === "four");
  assert.deepEqual(four.map((model) => [model.name, model.on]), [["GPT-4", "2023-03-15"], ["GPT-4 (Nov 2024)", "2024-11-01"]]);
  assert.deepEqual([...scoresById(twice)].sort(), [["four", 123], ["four-1", 150], ["next", 177], ["opus-4", 145], ["this-month", 170]]);
});

test("on a past day neither a mark nor a name from later is shown", () => {
  const sheet = css("src/components/season/season.css"), shown = "clamp(0, (var(--t) - var(--at)) * var(--days) * 100 + .5, 1)";
  assert.ok(rule(sheet, ".season[data-held] .season-bud").includes(`scale: ${shown}`));
  assert.ok(rule(sheet, ".season[data-held] .season-parts text").includes(`opacity: ${shown}`));
});

test("each mark opens when the growing stems reach it, by the easing the style sheet uses", () => {
  const sheet = css("src/components/season/season.css");
  assert.ok(sheet.includes(`season-grow var(--grow) cubic-bezier(${GROWTH.map((n) => String(n).replace(/^0/, "")).join(", ")}) var(--wait) backwards`));
  assert.ok(sheet.includes("calc(var(--wait) + var(--when) * var(--grow)) backwards"));
  assert.deepEqual([growsAt(0), growsAt(1)], [0, 1]);
  assert.equal(growsAt(0.51875), 0.369); // the curve halfway, by hand: x 0.36875, y 0.51875
  for (let t = 0; t < 1; t += 0.05) assert.ok(growsAt(t + 0.05) >= growsAt(t));
});

test("no mark is waiting for a script: before it opens it is not drawn, and after it the plain rules hold", () => {
  const sheet = css("src/components/season/season.css");
  assert.match(sheet, /@keyframes season-open \{ from \{ scale: 0; \} \}/);
  assert.match(sheet, /@keyframes season-name \{ from \{ opacity: 0; \} \}/);
  // Colours come from flat provider tones, never from a filter or a blend that could be missing on a first paint.
  assert.doesNotMatch(sheet, /filter:|mix-blend-mode|brightness\(|gradient\(/);
});
