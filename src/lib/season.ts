// The growing chart on the home page. Pure: no database and no React, so the
// drawing can be tested with plain values.
//
// Three lines and nothing else: height is performance, on one published scale
// (the Epoch Capabilities Index), and a line is the best model a lab had by then.
// It is flat until a better one comes out, and it never falls. Every other model
// is in the list on /history.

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
  /** The best model from before these days, and every one since that beat it. */
  labs: { provider: Provider; label: string; before: Measured | null; records: Measured[] }[];
}

export interface Mark { key: string; name: string; score: number; low: number | null; high: number | null; on: string; x: number; y: number; at: number; best: boolean; label: { x: number; y: number; anchor: "start" | "end" } | null }
export interface Stem { provider: Provider; label: string; path: string; marks: Mark[]; best: Measured | null; labelY: number }
export interface SeasonPlot { width: number; height: number; left: number; right: number; ground: number; stems: Stem[]; levels: { y: number; label: string }[]; ticks: { x: number; label: string }[] }
export interface PlotSize { width: number; height: number; left: number; right: number; top: number; bottom: number; /** Width of one letter of a name. */ letter: number; /** Room each name should have to itself. */ share: number; endGap: number; everyMonth: boolean }

export const WIDE: PlotSize = { width: 1112, height: 400, left: 44, right: 176, top: 34, bottom: 14, letter: 7, share: 140, endGap: 46, everyMonth: true };
/** A phone has the whole width for the lines. Who leads stands below them. */
export const COMPACT: PlotSize = { width: 400, height: 300, left: 30, right: 12, top: 30, bottom: 12, letter: 7.4, share: 100, endGap: 0, everyMonth: false };

const round = (n: number) => Math.round(n * 10) / 10;
const clamp = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n));
/** Each released model that was better than all before it, oldest first. Of several on one day only the best counts. */
export function records(models: readonly Measured[]): Measured[] {
  let best = -Infinity;
  return models.filter((model) => !model.announced).sort((a, b) => a.on.localeCompare(b.on) || b.score - a.score).filter((model) => model.score > best && ((best = model.score), true));
}

export function season(span: SpanKey, labs: SeasonLab[], now: Date): Season {
  const today = now.toISOString().slice(0, 10), to = Date.parse(today) + DAY, known = labs.map(({ provider, label, models }) => ({ provider, label, all: records(models.filter((model) => model.on <= today)) }));
  const first = Math.min(to, ...known.flatMap((lab) => lab.all.map((model) => Date.parse(model.on))));
  const from = span === "all" ? Date.UTC(new Date(first).getUTCFullYear(), 0, 1) : to - (span === "days" ? SEASON_DAYS : YEAR_DAYS) * DAY, start = new Date(from).toISOString().slice(0, 10);
  const cut = known.map(({ all, ...lab }) => ({ ...lab, before: all.filter((model) => model.on < start).at(-1) ?? null, records: all.filter((model) => model.on >= start) }));
  const scores = cut.flatMap((lab) => [...(lab.before ? [lab.before] : []), ...lab.records]).map((model) => model.score);
  // A little air under the lowest line, so that no lab seems to begin at nothing.
  const low = Math.min(...scores), high = Math.max(...scores), top = scores.length ? Math.ceil((high + 1) / 10) * 10 : 10, floor = scores.length ? round(low - Math.max(2, (high - low) * .18)) : 0;
  return { span, from: new Date(from).toISOString(), to: new Date(to).toISOString(), days: Math.round((to - from) / DAY), floor, top, labs: cut };
}

/** What the slider needs: every record at the slider's value for its day, 1 to `days`. */
export interface DayModel { name: string; id: string | null; score: number }
export interface SeasonDays { span: SpanKey; from: string; days: number; labs: { provider: Provider; label: string; before: DayModel | null; records: (DayModel & { v: number })[] }[] }

export function seasonDays({ span, from, days, labs }: Season): SeasonDays {
  const small = ({ name, id, score }: Measured): DayModel => ({ name, id, score }), v = (on: string) => Math.round((Date.parse(on) - Date.parse(from)) / DAY) + 1;
  return { span, from, days, labs: labs.map(({ provider, label, before, records }) => ({ provider, label, before: before && small(before), records: records.map((model) => ({ ...small(model), v: v(model.on) })) })) };
}

/** The best model a lab had on the day of that slider value. */
export const bestAt = ({ before, records }: SeasonDays["labs"][number], value: number): DayModel | null => records.filter((model) => model.v <= value).at(-1) ?? before;

/** The day a slider value stands for: value n is the end of the n-th day, and 0 the evening before the first. */
export const dayAt = ({ from }: Pick<SeasonDays, "from">, value: number) => new Date(Date.parse(from) + (value - 1) * DAY).toISOString().slice(0, 10);

/** The slider values on which a lab got better, in order. */
export const openDays = ({ labs }: SeasonDays) => [...new Set(labs.flatMap((lab) => lab.records.map((model) => model.v)))].sort((a, b) => a - b);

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
const overlap = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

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

/** A stem is flat until a better model comes out, and climbs to it over at most this share of the drawing: a few days, so that no stem rises long before the release. */
const CLIMB = .016;

export function seasonPlot({ span: kind, from, to, floor, top, labs }: Season, size: PlotSize): SeasonPlot {
  const start = Date.parse(from), span = Date.parse(to) - start, x0 = size.left, x1 = size.width - size.right, ground = size.height - size.bottom;
  const at = (on: string) => clamp((Date.parse(`${on}T12:00:00Z`) - start) / span, 0, 1), x = (t: number) => x0 + t * (x1 - x0);
  const rise = (score: number) => ground - ((score - floor) / (top - floor)) * (ground - size.top);
  const climb = Math.max(7, CLIMB * (x1 - x0) * (kind === "days" ? 1.6 : 1));

  const curves = labs.map(({ before, records }) => {
    const points = before ? [{ x: x0, y: rise(before.score) }] : [];
    for (const model of records) {
      const here = { x: x(at(model.on)), y: rise(model.score) }, last = points.at(-1);
      if (last && here.x - last.x > 1) points.push({ x: here.x - Math.min(climb, (here.x - last.x) * 0.7), y: last.y });
      if (last && here.x - last.x <= 1) points.pop();
      points.push(here);
    }
    if (!points.length) return null;
    if (x1 - points.at(-1)!.x > 0.5) points.push({ x: x1, y: points.at(-1)!.y });
    return { ...monotone(points.length > 1 ? points : [{ x: points[0].x - 1, y: points[0].y }, points[0]]), from: points[0].x, end: points.at(-1)!.y };
  });
  const marks = labs.map(({ records }) => records.map((model, n): Mark => {
    const t = at(model.on);
    return { key: model.key, name: model.name, score: model.score, low: model.low, high: model.high, on: model.on, x: round(x(t)), y: round(rise(model.score)), at: Math.round(t * 1e4) / 1e4, best: n === records.length - 1, label: null };
  }));

  // The names of the labs at the right end keep a fixed distance, however close the stems end.
  const ends = curves.map((curve) => curve?.end ?? ground);
  [...ends.keys()].sort((a, b) => ends[b] - ends[a]).reduce((below, i) => (ends[i] = round(Math.min(ends[i], below - size.endGap))), ground + size.endGap - 20);
  const lift = Math.max(0, 18 - Math.min(...ends));
  ends.forEach((y, i) => { ends[i] = round(y + lift); });

  // Few names, each right beside its mark. The best of a lab is named at the end of its stem, or below the drawing on a phone.
  const taken: Box[] = [];
  const place = (mark: Mark): Mark["label"] => {
    const w = mark.name.length * size.letter + 4, h = 15, right = Math.max(mark.x + 6, x0 + w);
    // Up and to the left nothing is in the way of a leader. Down and to the right is the free side of the last one.
    for (const box of [{ x: right - w, y: mark.y - 13 - h / 2 - 4, w, h }, { x: mark.x - 6, y: mark.y + 13, w, h }]) {
      if (box.y < 0 || box.y + h > ground - 6 || box.x + w > x1 + 4) continue;
      const room = { x: box.x - 6, y: box.y - 3, w: w + 12, h: h + 6 };
      if (taken.some((other) => overlap(room, other)) || marks.flat().some((other) => other !== mark && overlap(room, { x: other.x - 5, y: other.y - 5, w: 10, h: 10 }))) continue;
      // A stem only rises, so between two steps it lies between their two heights, however steep it is.
      if (curves.some((curve) => {
        if (!curve || box.x + w < curve.from) return false;
        const heights = Array.from({ length: Math.ceil(w / 4) + 1 }, (_, n) => curve.y(clamp(box.x + n * 4, curve.from, Math.min(box.x + w, x1))));
        return heights.slice(1).some((y, n) => heights[n] > box.y - 3 && y < box.y + h + 3);
      })) continue;
      taken.push(room);
      return box.x < mark.x - 6 ? { x: round(box.x + w), y: round(box.y + h / 2), anchor: "end" } : { x: round(box.x), y: round(box.y + h / 2), anchor: "start" };
    }
    return null;
  };
  // First the models that took the lead, the largest step first. In 90 days there is room for the others too.
  let lead = Math.max(0, ...labs.map((lab) => lab.before?.score ?? 0));
  const steps = marks.flat().sort((a, b) => a.on.localeCompare(b.on) || b.score - a.score).map((mark) => { const step = mark.score - lead; lead = Math.max(lead, mark.score); return { mark, step }; });
  let names = Math.floor((x1 - x0) / size.share);
  for (const { mark } of steps.filter(({ mark, step }) => !mark.best && (step > 0 || kind === "days")).sort((a, b) => b.step - a.step)) if (names && (mark.label = place(mark))) names--;

  const step = top - floor > 50 ? 20 : 10;
  return {
    width: size.width, height: size.height, left: x0, right: x1, ground,
    stems: labs.map((lab, i) => ({ provider: lab.provider, label: lab.label, path: curves[i]?.path ?? "", marks: marks[i], best: lab.records.at(-1) ?? lab.before, labelY: ends[i] })),
    levels: Array.from({ length: Math.floor((top - floor) / step) + 1 }, (_, i) => top - i * step).filter((score) => score > floor).map((score) => ({ y: round(rise(score)), label: String(score) })),
    ticks: ticks(kind, start, span, !size.everyMonth).map((tick) => ({ x: round(x(tick.at)), label: tick.label })),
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
