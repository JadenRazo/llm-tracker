// The growing chart on the home page. Pure: no database and no React, so the
// drawing can be tested with plain values.
//
// The height of a stem is a count, not a judgement. Over 90 days it rises by one
// for every stable release of the lab's coding tool; over a year, or over
// everything on record, by one for every model the lab released. Times run from
// left to right and all stems start at zero.

import type { Provider } from "@/lib/providers";

export const SPANS = ["days", "year", "all"] as const;
export type SpanKey = (typeof SPANS)[number];
export const spanFrom = (value: string | string[] | undefined): SpanKey => (value === "year" || value === "all" ? value : "days");
export const spanHref = (span: SpanKey) => (span === "days" ? "/" : `/?span=${span}`);

export const SEASON_DAYS = 90;
const YEAR_DAYS = 365, DAY = 86_400_000;

/** One thing that lifts a stem by one: a tool release, or a model when it has an ID. */
export interface Step { name: string; at: string; id?: string; /** Only the month was published. */ month?: true }
/** A model drawn as a ring, with its name where there is room. */
export interface Ring { id: string; name: string; on: string; flagship: boolean }
export interface SeasonLab { provider: Provider; label: string; steps: Step[]; rings: Ring[] }
/** From midnight to midnight, UTC, so that day n of the slider ends at from + n days. */
export interface Season { span: SpanKey; from: string; to: string; days: number; labs: SeasonLab[]; /** How many models the labs list today, for the 90 days. */ lineup?: number }

export interface Leaf { x: number; y: number; turn: number; at: number }
export interface Bud { id: string; name: string; x: number; y: number; at: number; flagship: boolean; label: { x: number; y: number; above: boolean } | null }
export interface Stem { provider: Provider; label: string; path: string; leaves: Leaf[]; buds: Bud[]; end: { x: number; y: number }; labelY: number; count: number }
export interface SeasonPlot { width: number; height: number; left: number; right: number; ground: number; stems: Stem[]; ticks: { x: number; label: string }[] }
export interface PlotSize { width: number; height: number; left: number; right: number; top: number; bottom: number; labels: "all" | "flagships"; letter: number; endGap: number }

export const WIDE: PlotSize = { width: 1112, height: 392, left: 14, right: 168, top: 54, bottom: 14, labels: "all", letter: 7, endGap: 46 };
export const COMPACT: PlotSize = { width: 400, height: 318, left: 10, right: 86, top: 46, bottom: 12, labels: "flagships", letter: 7.4, endGap: 42 };

const round = (n: number) => Math.round(n * 10) / 10;
const clamp = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n));

/** Keeps only what lies inside the window, oldest first, and one entry per release. */
export function season(span: SpanKey, labs: SeasonLab[], now: Date): Season {
  const to = Date.parse(now.toISOString().slice(0, 10)) + DAY;
  const first = Math.min(to, ...labs.flatMap((lab) => lab.steps.map((step) => Date.parse(step.at))));
  const from = span === "all" ? Date.UTC(new Date(first).getUTCFullYear(), 0, 1) : to - (span === "days" ? SEASON_DAYS : YEAR_DAYS) * DAY;
  const inside = (iso: string) => { const at = Date.parse(iso); return at >= from && at < to; };
  return {
    span, from: new Date(from).toISOString(), to: new Date(to).toISOString(), days: Math.round((to - from) / DAY),
    labs: labs.map((lab) => ({
      ...lab,
      steps: [...new Map(lab.steps.filter((step) => inside(step.at)).sort((a, b) => b.at.localeCompare(a.at)).map((step) => [step.id ?? step.name, step])).values()].reverse(),
      rings: lab.rings.filter((ring) => inside(ring.on)).sort((a, b) => a.on.localeCompare(b.on)),
    })),
  };
}

/** What the slider needs: every step and ring at the slider's value for its day, 1 to `days`. */
export interface SeasonDays { span: SpanKey; from: string; days: number; labs: { provider: Provider; label: string; steps: DayStep[]; rings: DayStep[] }[] }
export interface DayStep { v: number; name: string; id?: string; month?: true }

export function seasonDays({ span, from, days, labs }: Season): SeasonDays {
  const v = (iso: string) => Math.floor((Date.parse(iso) - Date.parse(from)) / DAY) + 1;
  return {
    span, from, days,
    labs: labs.map(({ provider, label, steps, rings }) => ({
      provider, label, steps: steps.map((step) => ({ v: v(step.at), name: step.name, ...(step.id && { id: step.id }), ...(step.month && { month: step.month }) })),
      // Over a longer span every ring is one of the steps already.
      rings: span === "days" ? rings.map((ring) => ({ v: v(ring.on), name: ring.name, id: ring.id })) : [],
    })),
  };
}

/** The day a slider value stands for: value n is the end of the n-th day, and 0 the evening before the first. */
export const dayAt = ({ from }: Pick<SeasonDays, "from">, value: number) => new Date(Date.parse(from) + (value - 1) * DAY).toISOString().slice(0, 10);

/** Where the list of every model shows that day. */
export const dayAnchor = (day: string) => `/history#d-${day}`;

/** The slider values on which something was released, in order. */
export const openDays = ({ labs }: SeasonDays) => [...new Set(labs.flatMap((lab) => [...lab.steps, ...lab.rings].map((step) => step.v)))].sort((a, b) => a - b);

/** `value` itself, or the nearest day with a release when one lies within `reach` days: on a long span one pixel is several days. */
export function snap(value: number, open: readonly number[], reach: number): number {
  const near = open.reduce((best, day) => (Math.abs(day - value) < Math.abs(best - value) ? day : best), Infinity);
  return Math.abs(near - value) <= reach ? near : value;
}

/** A smooth curve that never falls between two counts (monotone cubic, Fritsch and Carlson). */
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

/** How the drawing is cut for each span. A longer one has more counts, so its curve gets more points and its leaves are smaller. */
const DRAWN = { days: { knots: 15, tightKnots: 15 }, year: { knots: 26, tightKnots: 26 }, all: { knots: 60, tightKnots: 36 } } as const;
/** Leaves that open on the same day fan out from one point. */
const FAN = [-48, 42, -84, 78, -20, 16];
/** Above this, a name would cover something; its ring then stands alone. */
const CROWDED = 190, CROWDED_TIGHT = 40;

export function seasonPlot({ span: kind, from, to, labs }: Season, size: PlotSize): SeasonPlot {
  const start = Date.parse(from), span = Date.parse(to) - start, x0 = size.left, x1 = size.width - size.right, ground = size.height - size.bottom;
  const at = (iso: string) => clamp((Date.parse(iso.length === 10 ? `${iso}T12:00:00Z` : iso) - start) / span, 0, 1), x = (t: number) => x0 + t * (x1 - x0);
  const most = Math.max(1, ...labs.map((lab) => lab.steps.length));
  const rise = (count: number) => ground - (count / most) * (ground - size.top);
  const tight = size.labels === "flagships", KNOTS = DRAWN[kind][tight ? "tightKnots" : "knots"];

  const curves = labs.map((lab) => {
    const points = Array.from({ length: KNOTS + 1 }, (_, i) => {
      const t = i / KNOTS;
      return { x: x(t), y: rise(i === 0 ? 0 : lab.steps.filter((step) => at(step.at) <= t).length) };
    });
    // A lab that starts years later has no stem before that.
    const sprout = Math.max(0, points.findIndex((point) => point.y < ground) - 1);
    return monotone(points.slice(Math.min(sprout, KNOTS - 1)));
  });

  // Names of new models: a free place near its ring, away from other names, stems, rings and lead lines.
  const taken: Box[] = labs.flatMap((lab, i) => lab.rings.map((ring) => { const bx = x(at(ring.on)); return { x: bx - 9, y: curves[i].y(bx) - 9, w: 18, h: 18 }; }));
  const names: Box[] = [], lines: Box[] = [];
  // The names of the labs at the right end keep a fixed distance, however close the stems end. Between them a new model can have its name.
  const ends = labs.map((_, i) => curves[i].y(x1));
  [...ends.keys()].sort((a, b) => ends[b] - ends[a]).reduce((below, i) => (ends[i] = round(Math.min(ends[i], below - size.endGap))), ground + size.endGap - 20);
  if (!tight) taken.push(...ends.map((y) => ({ x: x1 + 4, y: y - 30, w: size.right, h: 56 })));
  const place = (stem: number, bx: number, by: number, words: string, flagship: boolean): Bud["label"] => {
    const w = words.length * size.letter + 6, h = tight ? 12 : 18;
    // From near to far, above and below. The nearest place is right under the ring, between the lowest stem and the ground.
    // Over eight years the stems are close and steep. A flagship may then stand far from its ring; a line across half the drawing is not worth an older name.
    const far = Array.from({ length: kind !== "all" ? 18 : flagship ? 34 : 11 }, (_, i) => 28 + i * 6);
    const options = [...(tight ? [16, -20] : [21]), ...far.flatMap((dy) => [-dy, dy + 2])].flatMap((dy) => [0, -0.25, 0.25, -0.4, 0.4, -0.5, 0.5].map((side) => {
      const dx = side * w;
      const cx = clamp(bx + dx, x0 + w / 2 - 6, x1 - w / 2 + (kind === "days" ? size.right * 0.3 : tight ? 0 : size.right * 0.55)), box = { x: cx - w / 2, y: by + dy - h / 2, w, h };
      const outside = box.y < 0 || box.y + h > ground - (tight ? 1 : 5);
      // Looked at every four units: a steep stem passes a name within a few.
      const onStems = curves.reduce((sum, curve, i) => sum + Array.from({ length: Math.ceil(w / 4) + 1 }, (_, n) => Math.min(box.x + n * 4, box.x + w)).filter((at) => {
        const y = curve.y(clamp(at, x0, x1));
        return y > box.y - (tight && dy > 0 ? 2 : i === stem ? 10 : 8) && y < box.y + h + (i === stem ? 10 : 8);
      }).length, 0);
      // The line from the ring to the name, as small steps: one every five units, so that no name fits between two of them.
      const lean = clamp(cx - bx, -12, 12), count = Math.ceil(Math.abs(dy) / 5), steps = (Math.abs(dy) < 26 ? [] : Array.from({ length: count }, (_, n) => (n + 1) / count)).map((f) => ({ x: bx + lean * f - 2, y: by + Math.sign(dy) * (11 + (Math.abs(dy) - 21) * f) - 2, w: 4, h: 4 }));
      const struck = steps.some((step) => names.some((other) => overlap(step, other) > 0)) || lines.some((other) => overlap(box, other) > 0);
      const crossed = steps.filter((step) => taken.some((other) => !(Math.abs(other.x + 9 - bx) < 0.5 && Math.abs(other.y + 9 - by) < 0.5) && overlap(step, other) > 0)).length
        + curves.filter((curve, i) => i !== stem && (curve.y(bx) - by) * Math.sign(dy) > 0 && Math.abs(curve.y(bx) - by) < Math.abs(dy)).length;
      const cost = (outside ? 1e4 : 0) + taken.reduce((sum, other) => sum + overlap(box, other), 0) * 4 + onStems * 20 + crossed * 45 + Math.abs(dy) * 0.6 + Math.abs(dx) * 0.05;
      return { cost, onStems, struck, box, steps, label: { x: round(cx), y: round(by + dy), above: dy < 0 } };
    }));
    const free = options.filter((one) => !one.onStems && !one.struck), best = (free.length ? free : options).reduce((a, b) => (b.cost < a.cost ? b : a));
    // A name lying on a stem cuts a gap into it, and a line through a name strikes it out. The slider still tells every one.
    if (best.onStems > 0 || best.struck || best.cost > (tight ? CROWDED_TIGHT : CROWDED) * (flagship ? 2 : 1)) return null;
    const name = { x: best.box.x - 5, y: best.box.y - 2, w: best.box.w + 10, h: best.box.h + 4 };
    taken.push(name, ...best.steps);
    names.push(name);
    lines.push(...best.steps);
    return best.label;
  };

  const stems: Stem[] = labs.map((lab, i) => {
    const curve = curves[i], onDay = new Map<string, number>();
    const leaves = lab.steps.map((step, n) => {
      const t = at(step.at), lx = x(t), y = curve.y(lx), slope = Math.atan2(curve.y(Math.min(x1, lx + 3)) - curve.y(Math.max(x0, lx - 3)), 6) * 180 / Math.PI;
      const same = onDay.get(step.at) ?? 0;
      onDay.set(step.at, same + 1);
      return { x: round(lx), y: round(y), turn: Math.round(slope + (kind === "days" ? (n % 2 ? 42 : -48) : FAN[(same + onDay.size) % FAN.length])), at: Math.round(t * 1e4) / 1e4 };
    });
    return { provider: lab.provider, label: lab.label, path: curve.path, leaves, buds: [], end: { x: round(x1), y: round(curve.y(x1)) }, labelY: ends[i], count: lab.steps.length };
  });
  // Today's flagships are named first, from the tallest stem down: its names stand on free ground, and the others take what is left.
  const order = labs.flatMap((lab, i) => lab.rings.map((ring) => ({ i, ring }))).sort((a, b) => Number(b.ring.flagship) - Number(a.ring.flagship) || (kind === "days" ? a.i - b.i : stems[a.i].end.y - stems[b.i].end.y));
  for (const { i, ring } of order) {
    const t = at(ring.on), bx = x(t), by = curves[i].y(bx);
    const label = kind !== "days" || size.labels === "all" || ring.flagship ? place(i, bx, by, ring.name, ring.flagship) : null;
    stems[i].buds.push({ id: ring.id, name: ring.name, x: round(bx), y: round(by), at: Math.round(t * 1e4) / 1e4, flagship: ring.flagship, label });
  }

  return { width: size.width, height: size.height, left: x0, right: x1, ground, stems, ticks: ticks(kind, start, span, tight).map((tick) => ({ x: round(x(tick.at)), label: tick.label })) };
}

/** The first day of each month, or of each year, with room between two names. */
function ticks(kind: SpanKey, start: number, span: number, tight: boolean): { at: number; label: string }[] {
  const first = new Date(start), year = first.getUTCFullYear(), found: { at: number; label: string }[] = [];
  const add = (day: number, label: string) => { if (day >= start && day < start + span * (kind === "days" ? .955 : tight ? .97 : .985)) found.push({ at: (day - start) / span, label }); };
  if (kind === "all") for (let y = year; Date.UTC(y, 0, 1) < start + span; y += tight ? 2 : 1) add(Date.UTC(y, 0, 1), String(y));
  // January carries the year, so a reader knows where one ends.
  else for (let m = 1; m <= 12; m++) {
    const day = new Date(Date.UTC(year, first.getUTCMonth() + m, 1)), january = day.getUTCMonth() === 0;
    if (kind === "days" || !tight || day.getUTCMonth() % 3 === 0) add(day.getTime(), kind === "year" && january ? String(day.getUTCFullYear()) : monthName.format(day));
  }
  return found;
}
