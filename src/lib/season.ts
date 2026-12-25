// The growing chart on the home page: every stable release of each lab's coding
// tool and every model of its current lineup over the last 90 days. Pure: no
// database and no React, so the drawing can be tested with plain values.
//
// The height of a stem is a count, not a judgement: it rises by one for every
// stable release. Times run from left to right and all stems start at zero.

import type { Provider } from "@/lib/providers";

export const SEASON_DAYS = 90;
const DAY = 86_400_000;

export interface SeasonRelease { version: string; at: string }
export interface SeasonLaunch { id: string; name: string; on: string; flagship: boolean }
export interface SeasonLab { provider: Provider; tool: string; releases: SeasonRelease[]; launches: SeasonLaunch[] }
export interface Season { from: string; to: string; labs: SeasonLab[] }

export interface Leaf { x: number; y: number; turn: number; at: number }
export interface Bud { id: string; name: string; x: number; y: number; at: number; flagship: boolean; label: { x: number; y: number; above: boolean } | null }
export interface Stem { provider: Provider; tool: string; path: string; leaves: Leaf[]; buds: Bud[]; end: { x: number; y: number }; labelY: number; count: number }
export interface SeasonPlot { width: number; height: number; left: number; right: number; ground: number; stems: Stem[]; months: { x: number; label: string }[] }
export interface PlotSize { width: number; height: number; left: number; right: number; top: number; bottom: number; labels: "all" | "flagships"; letter: number; endGap: number }

export const WIDE: PlotSize = { width: 1112, height: 392, left: 14, right: 168, top: 54, bottom: 14, labels: "all", letter: 7, endGap: 46 };
export const COMPACT: PlotSize = { width: 400, height: 318, left: 10, right: 86, top: 46, bottom: 12, labels: "flagships", letter: 7.4, endGap: 42 };

const round = (n: number) => Math.round(n * 10) / 10;
const clamp = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n));

/** Keeps only what lies inside the window, oldest first, and one entry per version. */
export function season(labs: SeasonLab[], now: Date): Season {
  const to = now.getTime(), from = to - SEASON_DAYS * DAY;
  const inside = (iso: string) => { const at = Date.parse(iso); return at >= from && at <= to; };
  return {
    from: new Date(from).toISOString(), to: now.toISOString(),
    labs: labs.map((lab) => ({
      ...lab,
      releases: [...new Map(lab.releases.filter((r) => inside(r.at)).sort((a, b) => b.at.localeCompare(a.at)).map((r) => [r.version, r])).values()].reverse(),
      launches: lab.launches.filter((l) => inside(l.on)).sort((a, b) => a.on.localeCompare(b.on)),
    })),
  };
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

export function seasonPlot({ from, to, labs }: Season, size: PlotSize): SeasonPlot {
  const start = Date.parse(from), span = Date.parse(to) - start, x0 = size.left, x1 = size.width - size.right, ground = size.height - size.bottom;
  const at = (iso: string) => clamp((Date.parse(iso) - start) / span, 0, 1), x = (t: number) => x0 + t * (x1 - x0);
  const most = Math.max(1, ...labs.map((lab) => lab.releases.length));
  const rise = (count: number) => ground - (count / most) * (ground - size.top);
  const KNOTS = 15;

  const curves = labs.map((lab) => monotone(Array.from({ length: KNOTS + 1 }, (_, i) => {
    const t = i / KNOTS;
    return { x: x(t), y: rise(i === 0 ? 0 : lab.releases.filter((r) => at(r.at) <= t).length) };
  })));

  // Names of new models: a free place near its ring, away from other names, stems, rings and lead lines.
  const taken: Box[] = labs.flatMap((lab, i) => lab.launches.map((launch) => { const bx = x(at(launch.on)); return { x: bx - 9, y: curves[i].y(bx) - 9, w: 18, h: 18 }; }));
  const place = (stem: number, bx: number, by: number, name: string): Bud["label"] => {
    const w = name.length * size.letter + 6, tight = size.labels === "flagships", h = tight ? 12 : 18;
    // On a phone a name may sit right under its ring, between the lowest stem and the ground.
    const options = [...(tight ? [16, -20] : []), -28, 30, -46, 48, -64, 66, -84, 86, -106, -130].flatMap((dy) => [0, -w * 0.25, w * 0.25, -w * 0.5, w * 0.5].map((dx) => {
      const cx = clamp(bx + dx, x0 + w / 2 - 6, x1 - w / 2 + size.right * 0.3), box = { x: cx - w / 2, y: by + dy - h / 2, w, h };
      const outside = box.y < 0 || box.y + h > ground - (tight ? 1 : 5);
      const onStems = curves.reduce((sum, curve, i) => sum + [0, 0.17, 0.33, 0.5, 0.67, 0.83, 1].filter((f) => {
        const y = curve.y(clamp(box.x + f * w, x0, x1));
        return y > box.y - (tight && dy > 0 ? 2 : i === stem ? 10 : 8) && y < box.y + h + (i === stem ? 10 : 8);
      }).length, 0);
      // The line from the ring to the name, as small steps.
      const lean = clamp(cx - bx, -12, 12), steps = (Math.abs(dy) < 20 ? [] : [0.2, 0.4, 0.6, 0.8, 1]).map((f) => ({ x: bx + lean * f - 2, y: by + Math.sign(dy) * (11 + (Math.abs(dy) - 21) * f) - 2, w: 4, h: 4 }));
      const crossed = steps.filter((step) => taken.some((other) => Math.abs(other.x + 9 - bx) > 0.5 && overlap(step, other) > 0)).length
        + curves.filter((curve, i) => i !== stem && (curve.y(bx) - by) * Math.sign(dy) > 0 && Math.abs(curve.y(bx) - by) < Math.abs(dy)).length;
      const cost = (outside ? 1e4 : 0) + taken.reduce((sum, other) => sum + overlap(box, other), 0) * 4 + onStems * 60 + crossed * 45 + Math.abs(dy) * 0.6 + Math.abs(dx) * 0.05;
      return { cost, box, steps, label: { x: round(cx), y: round(by + dy), above: dy < 0 } };
    }));
    const best = options.reduce((a, b) => (b.cost < a.cost ? b : a));
    taken.push({ x: best.box.x - 5, y: best.box.y - 2, w: best.box.w + 10, h: best.box.h + 4 }, ...best.steps);
    return best.label;
  };

  const stems: Stem[] = labs.map((lab, i) => {
    const curve = curves[i];
    const leaves = lab.releases.map((release, n) => {
      const t = at(release.at), lx = x(t), y = curve.y(lx), slope = Math.atan2(curve.y(Math.min(x1, lx + 3)) - curve.y(Math.max(x0, lx - 3)), 6) * 180 / Math.PI;
      return { x: round(lx), y: round(y), turn: Math.round(slope + (n % 2 ? 42 : -48)), at: Math.round(t * 1000) / 1000 };
    });
    return { provider: lab.provider, tool: lab.tool, path: curve.path, leaves, buds: [], end: { x: round(x1), y: round(curve.y(x1)) }, labelY: 0, count: lab.releases.length };
  });
  labs.forEach((lab, i) => {
    stems[i].buds = [...lab.launches].sort((a, b) => Number(b.flagship) - Number(a.flagship)).map((launch) => {
      const t = at(launch.on), bx = x(t), by = curves[i].y(bx);
      const label = size.labels === "all" || launch.flagship ? place(i, bx, by, launch.name) : null;
      return { id: launch.id, name: launch.name, x: round(bx), y: round(by), at: Math.round(t * 1000) / 1000, flagship: launch.flagship, label };
    });
  });
  // The names at the right end keep a fixed distance, however close the stems end.
  [...stems].sort((a, b) => b.end.y - a.end.y).reduce((below, stem) => (stem.labelY = round(Math.min(stem.end.y, below - size.endGap))), ground + size.endGap - 20);

  const months: SeasonPlot["months"] = [];
  const first = new Date(start);
  for (let m = 1; m <= 4; m++) {
    const day = Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + m, 1);
    if (day < start + span - 4 * DAY) months.push({ x: round(x((day - start) / span)), label: monthName.format(day) });
  }
  return { width: size.width, height: size.height, left: x0, right: x1, ground, stems, months };
}
