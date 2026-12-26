// The growing chart on the home page. Pure: no database and no React, so the
// drawing can be tested with plain values.
//
// Height is performance, on one published scale (the Epoch Capabilities Index).
// Every measured model stands at its own day and score. The stem of a lab joins
// its best model so far: it is flat until a better one comes out, and it never
// falls. Times run from left to right.

import type { Provider } from "@/lib/providers";

export const SPANS = ["days", "year", "all"] as const;
export type SpanKey = (typeof SPANS)[number];
export const spanFrom = (value: string | string[] | undefined): SpanKey => (value === "days" || value === "all" ? value : "year");
export const spanHref = (span: SpanKey) => (span === "year" ? "/" : `/?span=${span}`);

export const SEASON_DAYS = 90;
const YEAR_DAYS = 365, DAY = 86_400_000;

export interface Measured {
  /** The publisher's label, one per result. */
  key: string;
  /** Our page about the model; null when it has none. */
  id: string | null;
  name: string;
  /** YYYY-MM-DD */
  on: string;
  score: number;
  low: number | null;
  high: number | null;
  /** In a lab's lineup today. */
  current: boolean;
  /** Measured, but not released: drawn apart, and no part of the stem. */
  announced: boolean;
}
export interface SeasonLab { provider: Provider; label: string; models: Measured[] }
/** From midnight to midnight, UTC, so that day n of the slider ends at from + n days. */
export interface Season {
  span: SpanKey; from: string; to: string; days: number;
  /** The scores at the ground and at the top of the drawing. */
  floor: number; top: number;
  /** Measured in these days, but below the ground of the drawing. */
  below: number;
  /** `before` is the best model from before the first day: the height at which the stem enters. */
  labs: (SeasonLab & { before: Measured | null })[];
}

export interface Mark { key: string; name: string; score: number; low: number | null; high: number | null; on: string; x: number; y: number; at: number; kind: "record" | "leaf" | "announced"; best: boolean; turn: number; label: { x: number; y: number; above: boolean } | null }
export interface Stem { provider: Provider; label: string; path: string; marks: Mark[]; best: Measured | null; labelY: number }
export interface SeasonPlot { width: number; height: number; left: number; right: number; ground: number; stems: Stem[]; levels: { y: number; label: string }[]; ticks: { x: number; label: string }[] }
export interface PlotSize { width: number; height: number; left: number; right: number; top: number; bottom: number; labels: "all" | "best"; letter: number; endGap: number }

export const WIDE: PlotSize = { width: 1112, height: 420, left: 44, right: 176, top: 34, bottom: 14, labels: "all", letter: 7, endGap: 46 };
/** What the drawing calls a mark. */
export const calledIn = ({ name, kind }: Pick<Mark, "name" | "kind">) => (kind === "announced" ? `${name}, announced` : name);
export const COMPACT: PlotSize = { width: 400, height: 340, left: 32, right: 82, top: 34, bottom: 12, labels: "best", letter: 7.4, endGap: 50 };

const round = (n: number) => Math.round(n * 10) / 10;
const clamp = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n));
const better = (a: Measured | null, b: Measured) => (!a || b.score > a.score ? b : a);
export const bestOf = (models: readonly Measured[]): Measured | null => models.filter((model) => !model.announced).reduce<Measured | null>(better, null);

/** Keeps what lies inside the window, oldest first, and the best model from before it. */
export function season(span: SpanKey, labs: SeasonLab[], now: Date): Season {
  const today = now.toISOString().slice(0, 10), to = Date.parse(today) + DAY, known = labs.map((lab) => ({ ...lab, models: lab.models.filter((model) => model.on <= today).sort((a, b) => a.on.localeCompare(b.on) || a.score - b.score) }));
  const first = Math.min(to, ...known.flatMap((lab) => lab.models.map((model) => Date.parse(model.on))));
  const from = span === "all" ? Date.UTC(new Date(first).getUTCFullYear(), 0, 1) : to - (span === "days" ? SEASON_DAYS : YEAR_DAYS) * DAY, start = new Date(from).toISOString().slice(0, 10);
  const cut = known.map((lab) => ({ ...lab, before: bestOf(lab.models.filter((model) => model.on < start)), models: lab.models.filter((model) => model.on >= start) }));
  const scores = cut.flatMap((lab) => lab.models.map((model) => model.score)).sort((a, b) => a - b), starts = cut.flatMap((lab) => lab.before?.score ?? []);
  // One very small model far under all others would press the whole drawing into its upper half. It is left out, and the page says so. Where a stem begins is always on the drawing.
  const low = Math.min(...starts, scores.find((score, i) => (scores[i + 3] ?? score) - score < 25) ?? starts[0] ?? 0), floor = Math.floor((low - 1) / 10) * 10, top = Math.ceil((Math.max(...starts, ...scores, 0) + 1) / 10) * 10;
  return {
    span, from: new Date(from).toISOString(), to: new Date(to).toISOString(), days: Math.round((to - from) / DAY), floor, top,
    below: scores.filter((score) => score < floor).length,
    labs: cut.map((lab) => ({ ...lab, models: lab.models.filter((model) => model.score >= floor) })),
  };
}

/** What the slider needs: every model at the slider's value for its day, 1 to `days`. */
export interface DayModel { v: number; name: string; id: string | null; score: number; announced?: true }
export interface SeasonDays { span: SpanKey; from: string; days: number; labs: { provider: Provider; label: string; before: { name: string; score: number } | null; models: DayModel[] }[] }

export function seasonDays({ span, from, days, labs }: Season): SeasonDays {
  const v = (on: string) => Math.round((Date.parse(on) - Date.parse(from)) / DAY) + 1;
  return {
    span, from, days,
    labs: labs.map(({ provider, label, before, models }) => ({
      provider, label, before: before && { name: before.name, score: before.score },
      models: models.map((model) => ({ v: v(model.on), name: model.name, id: model.id, score: model.score, ...(model.announced && { announced: true as const }) })),
    })),
  };
}

/** The best model a lab had on the day of that slider value. */
export const bestAt = ({ before, models }: SeasonDays["labs"][number], value: number) =>
  models.reduce<{ name: string; score: number } | null>((best, model) => (model.v <= value && !model.announced && (!best || model.score > best.score) ? model : best), before);

/** The day a slider value stands for: value n is the end of the n-th day, and 0 the evening before the first. */
export const dayAt = ({ from }: Pick<SeasonDays, "from">, value: number) => new Date(Date.parse(from) + (value - 1) * DAY).toISOString().slice(0, 10);

/** Where the list of every model shows that day. */
export const dayAnchor = (day: string) => `/history#d-${day}`;

/** The slider values on which something was released, in order. */
export const openDays = ({ labs }: SeasonDays) => [...new Set(labs.flatMap((lab) => lab.models.map((model) => model.v)))].sort((a, b) => a - b);

/** `value` itself, or the nearest day with a release when one lies within `reach` days: on a long span one pixel is several days. */
export function snap(value: number, open: readonly number[], reach: number): number {
  const near = open.reduce((best, day) => (Math.abs(day - value) < Math.abs(best - value) ? day : best), Infinity);
  return Math.abs(near - value) <= reach ? near : value;
}

/** Who is ahead, or was, in one sentence. Scores that round to the same number are level: the publisher's margin is far wider than that. */
export function standing(labs: readonly { name: string; score: number }[], past = false): string {
  const order = labs.map(({ name, score }) => ({ name, score: Math.round(score) })).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  if (!order.length) return "";
  const list = (names: string[]) => new Intl.ListFormat("en-US").format(names), ahead = order.filter((one) => one.score === order[0].score), behind = order.slice(ahead.length);
  const start = ahead.length > 1 ? `${list(ahead.map((one) => one.name))} ${past ? "were" : "are"} level at ${ahead[0].score}` : `${ahead[0].name} ${past ? "had" : "has"} the highest score, ${ahead[0].score}`;
  const groups = [...new Set(behind.map((one) => one.score))].map((score) => `${list(behind.filter((one) => one.score === score).map((one) => one.name))} at ${score}`);
  return `${start}${groups.length ? `, then ${list(groups)}` : ""}.`;
}

/** A smooth curve that never falls between two points (monotone cubic, Fritsch and Carlson). */
function monotone(points: { x: number; y: number }[]) {
  const n = points.length, slope: number[] = [], tangent: number[] = [];
  for (let i = 0; i < n - 1; i++) slope.push((points[i + 1].y - points[i].y) / (points[i + 1].x - points[i].x));
  for (let i = 0; i < n; i++) {
    const before = slope[i - 1] ?? slope[0], after = slope[i] ?? slope[n - 2];
    tangent.push(before * after <= 0 ? 0 : (before + after) / 2);
  }
  for (let i = 0; i < n - 1; i++) {
    if (slope[i] === 0) { tangent[i] = 0; tangent[i + 1] = 0; continue; }
    const a = tangent[i] / slope[i], b = tangent[i + 1] / slope[i], size = Math.hypot(a, b);
    if (size > 3) { tangent[i] = (3 * a / size) * slope[i]; tangent[i + 1] = (3 * b / size) * slope[i]; }
  }
  const piece = (x: number) => clamp(points.findIndex((p) => p.x >= x) - 1, 0, n - 2);
  return {
    path: points.slice(1).reduce((d, p, i) => {
      const q = points[i], third = (p.x - q.x) / 3;
      return `${d}C${round(q.x + third)} ${round(q.y + tangent[i] * third)} ${round(p.x - third)} ${round(p.y - tangent[i + 1] * third)} ${round(p.x)} ${round(p.y)}`;
    }, `M${round(points[0].x)} ${round(points[0].y)}`),
    y(x: number) {
      const i = x >= points[n - 1].x ? n - 2 : piece(x), p = points[i], q = points[i + 1], h = q.x - p.x, t = clamp((x - p.x) / h, 0, 1);
      return (2 * t ** 3 - 3 * t ** 2 + 1) * p.y + (t ** 3 - 2 * t ** 2 + t) * h * tangent[i] + (3 * t ** 2 - 2 * t ** 3) * q.y + (t ** 3 - t ** 2) * h * tangent[i + 1];
    },
  };
}

const monthName = new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" });
type Box = { x: number; y: number; w: number; h: number };
const overlap = (a: Box, b: Box) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

/** How the drawing grows: the easing of its stems, as in season.css. */
export const GROWTH = [0.35, 0.05, 0.3, 1] as const;
/**
 * The moment, as a share of the growth, at which the stems pass a place on the ground. Each leaf and name then opens by
 * itself, with a delay. Following the stems' own number instead would restyle every one of them on every frame.
 */
export function growsAt(place: number): number {
  const [x1, y1, x2, y2] = GROWTH, curve = (a: number, b: number, u: number) => 3 * a * u * (1 - u) ** 2 + 3 * b * u ** 2 * (1 - u) + u ** 3;
  let low = 0, high = 1;
  for (let i = 0; i < 24; i++) { const u = (low + high) / 2; if (curve(y1, y2, u) < place) low = u; else high = u; }
  return Number(curve(x1, x2, high).toFixed(3));
}

/** Above this, a name would cover something; its mark then stands alone. */
const CROWDED = 190, CROWDED_TIGHT = 60;
/** A stem is flat until a better model comes out, and climbs to it over at most this share of the drawing: a few days, so that no stem rises long before the release. */
const CLIMB = .03;

export function seasonPlot({ span: kind, from, to, floor, top, labs }: Season, size: PlotSize): SeasonPlot {
  const start = Date.parse(from), span = Date.parse(to) - start, x0 = size.left, x1 = size.width - size.right, ground = size.height - size.bottom;
  const at = (on: string) => clamp((Date.parse(`${on}T12:00:00Z`) - start) / span, 0, 1), x = (t: number) => x0 + t * (x1 - x0);
  const rise = (score: number) => ground - ((score - floor) / (top - floor)) * (ground - size.top);
  const tight = size.labels === "best", climb = Math.max(10, CLIMB * (x1 - x0) * (kind === "days" ? 1.6 : 1));

  const curves = labs.map(({ before, models }) => {
    const points = before ? [{ x: x0, y: rise(before.score) }] : [], records = new Set<string>();
    let best = before;
    for (const model of models) {
      // Of several on one day only the best lifts the stem: they come in the order of their scores.
      if (model.announced || (best && model.score <= best.score) || models.some((other) => other.on === model.on && !other.announced && other.score > model.score)) continue;
      const here = { x: x(at(model.on)), y: rise(model.score) }, last = points.at(-1);
      if (last && here.x - last.x > 1) points.push({ x: here.x - Math.min(climb, (here.x - last.x) * 0.7), y: last.y });
      if (last && here.x - last.x <= 1) points.pop();
      points.push(here);
      records.add(model.key);
      best = model;
    }
    if (!points.length) return null;
    if (x1 - points.at(-1)!.x > 0.5) points.push({ x: x1, y: points.at(-1)!.y });
    return { ...monotone(points.length > 1 ? points : [{ x: points[0].x - 1, y: points[0].y }, points[0]]), from: points[0].x, end: points.at(-1)!.y, records, best };
  });

  const marks = labs.map((lab, i) => lab.models.map((model, n): Mark => {
    const t = at(model.on), record = !!curves[i]?.records.has(model.key);
    return {
      key: model.key, name: model.name, score: model.score, low: model.low, high: model.high, on: model.on,
      x: round(x(t)), y: round(rise(model.score)), at: Math.round(t * 1e4) / 1e4, kind: model.announced ? "announced" : record ? "record" : "leaf", best: curves[i]?.best === model, turn: n % 2 ? 28 : -34, label: null,
    };
  }));

  // The names of the labs at the right end keep a fixed distance, however close the stems end.
  const ends = curves.map((curve) => curve?.end ?? ground);
  [...ends.keys()].sort((a, b) => ends[b] - ends[a]).reduce((below, i) => (ends[i] = round(Math.min(ends[i], below - size.endGap))), ground + size.endGap - 20);
  const lift = Math.max(0, 18 - Math.min(...ends));
  ends.forEach((y, i) => { ends[i] = round(y + lift); });

  // Names: a free place near the mark, away from other names, stems, marks and lead lines.
  const taken: Box[] = [
    ...marks.flat().map((mark) => ({ x: mark.x - 8, y: mark.y - 8, w: 16, h: 16 })),
    ...(tight ? [] : ends.map((y) => ({ x: x1 + 4, y: y - 30, w: size.right, h: 56 }))),
  ];
  const names: Box[] = [], lines: Box[] = [];
  const place = (stem: number, mark: Mark): Mark["label"] => {
    const { x: bx, y: by } = mark, w = calledIn(mark).length * size.letter + 6, h = tight ? 12 : 17;
    const far = Array.from({ length: kind === "all" ? 11 : 16 }, (_, i) => 28 + i * 6);
    const options = [...(tight ? [-16, 18] : [-19, 21]), ...far.flatMap((dy) => [-dy, dy + 2])].flatMap((dy) => [0, -0.25, 0.25, -0.4, 0.4, -0.5, 0.5].map((side) => {
      const dx = side * w;
      const cx = clamp(bx + dx, x0 + w / 2 - 6, x1 - w / 2 + (tight ? 0 : size.right * 0.3)), box = { x: cx - w / 2, y: by + dy - h / 2, w, h };
      const outside = box.y < 0 || box.y + h > ground - (tight ? 1 : 5);
      // In steps of four units. A stem only rises, so between two steps it lies between their two heights, however steep it is.
      const onStems = curves.reduce((sum, curve, i) => {
        if (!curve || box.x + w < curve.from - 2) return sum;
        const room = i === stem ? 6 : 7, heights = Array.from({ length: Math.ceil(w / 4) + 1 }, (_, n) => curve.y(clamp(box.x + n * 4, curve.from, Math.min(box.x + w, x1))));
        return sum + heights.slice(1).filter((y, n) => heights[n] > box.y - room && y < box.y + h + room).length;
      }, 0);
      // The line from the mark to the name, as small steps: one every five units, so that no name fits between two of them.
      const lean = clamp(cx - bx, -12, 12), count = Math.ceil(Math.abs(dy) / 5), steps = (Math.abs(dy) < 26 ? [] : Array.from({ length: count }, (_, n) => (n + 1) / count)).map((f) => ({ x: bx + lean * f - 2, y: by + Math.sign(dy) * (11 + (Math.abs(dy) - 21) * f) - 2, w: 4, h: 4 }));
      const struck = steps.some((step) => names.some((other) => overlap(step, other) > 0)) || lines.some((other) => overlap(box, other) > 0);
      const crossed = steps.filter((step) => taken.some((other) => !(Math.abs(other.x + 8 - bx) < 0.5 && Math.abs(other.y + 8 - by) < 0.5) && overlap(step, other) > 0)).length
        + curves.filter((curve, i) => curve && i !== stem && bx >= curve.from && (curve.y(bx) - by) * Math.sign(dy) > 0 && Math.abs(curve.y(bx) - by) < Math.abs(dy)).length;
      const cost = (outside ? 1e4 : 0) + taken.reduce((sum, other) => sum + overlap(box, other), 0) * 4 + onStems * 20 + crossed * 45 + Math.abs(dy) * 0.6 + Math.abs(dx) * 0.05;
      return { cost, onStems, struck, box, steps, label: { x: round(cx), y: round(by + dy), above: dy < 0 } };
    }));
    const free = options.filter((one) => !one.onStems && !one.struck), best = (free.length ? free : options).reduce((a, b) => (b.cost < a.cost ? b : a));
    // A name lying on a stem cuts a gap into it, and a line through a name strikes it out. The slider still tells every one.
    if (best.onStems > 0 || best.struck || best.cost > (tight ? CROWDED_TIGHT : CROWDED)) return null;
    const name = { x: best.box.x - 5, y: best.box.y - 2, w: best.box.w + 10, h: best.box.h + 4 };
    taken.push(name, ...best.steps);
    names.push(name);
    lines.push(...best.steps);
    return best.label;
  };

  // The best model of each lab is named elsewhere: at the end of its stem, and on a phone in the sentence below the drawing.
  // Of the others, the ones a reader looks for come first: those that were ahead of every other model, then the rest of today's.
  const all = labs.flatMap((lab, i) => lab.models.map((model, n) => ({ i, model, mark: marks[i][n] })));
  const led = (model: Measured) => !model.announced && !labs.some((lab) => (lab.before && lab.before.score >= model.score) || lab.models.some((other) => other !== model && !other.announced && other.on <= model.on && other.score >= model.score));
  const rank = ({ model, mark }: (typeof all)[number]) => (model.announced ? 1 : kind === "days" && model.current ? 2 : led(model) ? 3 : model.current ? 4 : mark.kind === "record" ? 5 : 9);
  for (const one of all.map((one) => ({ ...one, rank: rank(one) })).filter((one) => one.rank <= (tight ? 3 : 5)).sort((a, b) => a.rank - b.rank || b.model.score - a.model.score)) {
    if (!one.mark.best) one.mark.label = place(one.i, one.mark);
  }

  const step = top - floor > 50 ? 20 : 10;
  return {
    width: size.width, height: size.height, left: x0, right: x1, ground,
    stems: labs.map((lab, i) => ({ provider: lab.provider, label: lab.label, path: curves[i]?.path ?? "", marks: marks[i], best: curves[i]?.best ?? null, labelY: ends[i] })),
    levels: Array.from({ length: Math.floor((top - floor) / step) + 1 }, (_, i) => top - i * step).filter((score) => score > floor).map((score) => ({ y: round(rise(score)), label: String(score) })),
    ticks: ticks(kind, start, span, tight).map((tick) => ({ x: round(x(tick.at)), label: tick.label })),
  };
}

/** The first day of each month, or of each year, with room between two names. */
function ticks(kind: SpanKey, start: number, span: number, tight: boolean): { at: number; label: string }[] {
  const first = new Date(start), year = first.getUTCFullYear(), found: { at: number; label: string }[] = [];
  const add = (day: number, label: string) => { if (day >= start && day < start + span * (kind === "days" ? .955 : tight ? .97 : .985)) found.push({ at: (day - start) / span, label }); };
  if (kind === "all") for (let y = year; Date.UTC(y, 0, 1) < start + span; y++) add(Date.UTC(y, 0, 1), String(y));
  // January carries the year, so a reader knows where one ends.
  else for (let m = 1; m <= 12; m++) {
    const day = new Date(Date.UTC(year, first.getUTCMonth() + m, 1)), january = day.getUTCMonth() === 0;
    if (kind === "days" || !tight || day.getUTCMonth() % 3 === 0) add(day.getTime(), kind === "year" && january ? String(day.getUTCFullYear()) : monthName.format(day));
  }
  return found;
}
