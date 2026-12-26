import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { ListedModel } from "@/lib/model-catalog";
import { byYear, dayOf, landmarks, timeline } from "@/lib/model-timeline";
import type { Provider } from "@/lib/providers";
import { COMPACT, GROWTH, SPANS, WIDE, dayAt, growsAt, openDays, season, seasonDays, seasonPlot, snap, spanFrom, spanHref } from "@/lib/season";
import { modelLabs } from "@/lib/season-read";

const css = (file: string) => readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
/** The declarations of the first rule with exactly this selector. */
const rule = (sheet: string, selector: string) => {
  const found = sheet.match(new RegExp(`(?:^|[}\\n])\\s*${selector.replace(/[.:\-]/g, "\\$&")}\\s*\\{([^}]*)\\}`));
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
const spanOf = (span: "year" | "all") => season(span, modelLabs(KNOWN, [], NOW), NOW);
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

test("each time span has its own address and an unknown one is the 90 days", () => {
  assert.deepEqual(SPANS.map(spanHref), ["/", "/?span=year", "/?span=all"]);
  for (const span of SPANS) assert.equal(spanFrom(new URL(spanHref(span), "https://example.com").searchParams.get("span") ?? undefined), span);
  assert.equal(spanFrom("forever"), "days");
  assert.equal(spanFrom(["all", "year"]), "days");
});

test("a year holds 365 days up to today, and everything starts with the year of the first model", () => {
  const year = spanOf("year"), all = spanOf("all");
  assert.deepEqual([year.from, year.to, year.days], ["2025-12-27T00:00:00.000Z", "2026-12-27T00:00:00.000Z", 365]);
  assert.equal(all.from, "2018-01-01T00:00:00.000Z");
  assert.deepEqual(year.labs.map((one) => one.steps.length), [0, 1, 4]);
  assert.deepEqual(all.labs.map((one) => one.steps.length), [2, 6, 4], "an announced model, an alias and an undated model lift no stem");
});

test("the slider counts a model from its own day on, and the last day is today", () => {
  const days = seasonDays(spanOf("all")), four = lab(days.labs, "openai").steps.find((step) => step.id === "four")!;
  assert.equal(dayAt(days, four.v), "2023-03-14");
  assert.equal(dayAt(days, days.days), TODAY);
  assert.deepEqual([dayAt(days, 1), dayAt(days, 0)], ["2018-01-01", "2017-12-31"], "the left end is the evening before, not the first day twice");
  assert.equal(lab(days.labs, "openai").steps.filter((step) => step.v <= four.v).length, 4);
  assert.equal(lab(days.labs, "openai").steps.filter((step) => step.v <= four.v - 1).length, 2);
  assert.equal(lab(days.labs, "gemini").steps.find((step) => step.id === "live")!.month, true);
  const open = openDays(days);
  assert.equal(new Set(open).size, open.length);
  assert.equal(snap(four.v + 5, open, 7), four.v);
  assert.equal(snap(four.v + 9, open, 7), four.v + 9);
  assert.equal(snap(100, [], 7), 100);
});

test("a stem ends at its count, starts with its first release and draws one leaf for each", () => {
  for (const size of [WIDE, COMPACT]) for (const span of ["year", "all"] as const) {
    const plot = seasonPlot(spanOf(span), size), stem = lab(plot.stems, "openai");
    for (const one of plot.stems) assert.equal(one.leaves.length, one.count);
    const most = Math.max(...plot.stems.map((one) => one.count));
    assert.equal(stem.end.y, Math.round((plot.ground - (stem.count / most) * (plot.ground - size.top)) * 10) / 10);
    for (const bud of plot.stems.flatMap((one) => one.buds)) if (bud.label) assert.ok(bud.label.x > 0 && bud.label.x < size.width && bud.label.y > 0 && bud.label.y < plot.ground, `${bud.name} stands outside the drawing`);
    assert.equal(new Set(plot.ticks.map((tick) => tick.label)).size, plot.ticks.length);
  }
  const plot = seasonPlot(spanOf("all"), WIDE), claude = Number(lab(plot.stems, "claude").path.match(/^M([\d.]+)/)![1]);
  assert.ok(claude > plot.left + (plot.right - plot.left) * .6, "no stem before the first model of a lab");
  assert.deepEqual(plot.ticks.map((tick) => tick.label), ["2018", "2019", "2020", "2021", "2022", "2023", "2024", "2025", "2026"]);
});

test("no name stands on a stem or on another name, however many models come at once", () => {
  let seed = 7, named = 0, rings = 0; const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const names = ["Claude Opus 5.6", "GPT-6.3 Astra", "Gemini Hydrogen", "Claude Fable 5.2", "GPT-6", "Gemini 3.5 Flash-Lite"];
  for (let run = 0; run < 40; run++) {
    const at = () => new Date(Date.parse("2026-09-29T00:00:00Z") + random() * 88 * 86_400_000).toISOString();
    const labs = (["claude", "openai", "gemini"] as const).map((provider, i) => ({ provider, label: provider, steps: Array.from({ length: 6 + Math.floor(random() * 70) }, (_, n) => ({ name: `${i}.${n}.0`, at: at() })).sort((a, b) => a.at.localeCompare(b.at)), rings: Array.from({ length: 1 + Math.floor(random() * 5) }, (_, n) => ({ id: `${provider}-${n}`, name: names[Math.floor(random() * names.length)], on: at().slice(0, 10), flagship: n === 0 })) }));
    for (const size of [WIDE, COMPACT]) {
      const plot = seasonPlot(season("days", labs, NOW), size), boxes = plot.stems.flatMap((stem) => stem.buds.flatMap((bud) => (bud.label ? [{ name: bud.name, x: bud.label.x, y: bud.label.y, half: bud.name.length * 3.1 }] : [])));
      named += boxes.length; rings += plot.stems.flatMap((stem) => stem.buds).length;
      for (const [i, a] of boxes.entries()) {
        for (const b of boxes.slice(i + 1)) assert.ok(Math.abs(a.x - b.x) >= a.half + b.half - 1 || Math.abs(a.y - b.y) >= 10, `run ${run}: ${a.name} on ${b.name}`);
        for (const stem of plot.stems) {
          const n = [...stem.path.matchAll(/-?[\d.]+/g)].map(Number); let [x, y] = n;
          for (let k = 2; k < n.length; k += 6) {
            const [ax, ay, bx, by, ex, ey] = n.slice(k, k + 6);
            for (let t = 0; t <= 1; t += .02) { const u = 1 - t, px = u ** 3 * x + 3 * u * u * t * ax + 3 * u * t * t * bx + t ** 3 * ex, py = u ** 3 * y + 3 * u * u * t * ay + 3 * u * t * t * by + t ** 3 * ey; assert.ok(Math.abs(px - a.x) > a.half - 2 || Math.abs(py - a.y) > 4.5, `run ${run}: ${a.name} on the stem of ${stem.provider}`); }
            [x, y] = [ex, ey];
          }
        }
      }
    }
  }
  // Far more crowded than the real lists, where nearly every ring has its name. A name that finds no clear place is left out.
  assert.ok(named / rings > .5, `only ${named} of ${rings} rings have their name`);
});

test("90 days count the tool's releases once each and leave older ones out", () => {
  const at = ["2026-12-26T09:00:00Z", "2026-12-26T09:00:00Z", "2026-09-28T00:00:00Z", "2026-09-27T23:59:00Z"].map((iso, i) => ({ name: ["2.0.1", "2.0.1", "1.0.1", "1.0.0"][i], at: new Date(iso).toISOString() }));
  const days = season("days", [{ provider: "claude", label: "Tool", steps: at, rings: [{ id: "m", name: "M", on: TODAY, flagship: true }] }], NOW);
  assert.deepEqual(days.labs[0].steps.map((step) => step.name), ["1.0.1", "2.0.1"]);
  assert.deepEqual(seasonDays(days).labs[0].steps.map((step) => step.v), [1, 90]);
  assert.deepEqual(seasonDays(days).labs[0].rings, [{ v: 90, name: "M", id: "m" }]);
});

test("each leaf opens when the growing stems reach it, by the easing the style sheet uses", () => {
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
