// The growing chart on the home page. Pure: no database and no React, so the
// drawing can be tested with plain values.
//
// Three lines: height is performance, on one published scale (the Epoch Capabilities
// Index), and a line is the best model a lab had by then. It is level until the day a
// better one comes out, goes straight up on that day and never falls.
// Beside the lines stand a few dots: models a lab offers today that are not its best.
// Somebody who looks for the newest model must find it. The rest is on /history.

import type { Provider } from "@/lib/providers";

export const SPANS = ["days", "year", "all"] as const;
export type SpanKey = (typeof SPANS)[number];
export const spanFrom = (value: string | string[] | undefined): SpanKey => (value === "days" || value === "all" ? value : "year");
export const spanHref = (span: SpanKey) => (span === "year" ? "/" : `/?span=${span}`);

export const SEASON_DAYS = 90;
const YEAR_DAYS = 365, DAY = 86_400_000;
/** So long a model counts as new: its name may stand away from its mark when there is no room beside it. */
const NEW_DAYS = 30;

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
  /** Measured, but not released: drawn apart, and no part of the stem. */
  announced: boolean;
}
export interface SeasonLab { provider: Provider; label: string; models: Measured[] }
/** From midnight to midnight, UTC, so that day n of the slider ends at from + n days. */
export interface Season {
  span: SpanKey; from: string; to: string; days: number;
  /** The scores at the ground and at the top of the drawing. */
  floor: number; top: number;
  /** The best model from before these days, every one since that beat it, and models offered today that did not. */
  labs: { provider: Provider; label: string; before: Measured | null; records: Measured[]; others: Measured[] }[];
}

export interface Mark { key: string; name: string; score: number; low: number | null; high: number | null; on: string; x: number; y: number; at: number; best: boolean; label: { text: string; x: number; y: number; anchor: "start" | "end"; /** The path from the mark, at 0 0, to a name that stands further off. */ leader: string | null } | null }
export interface Stem { provider: Provider; label: string; path: string; marks: Mark[]; /** Beside the line. */ others: Mark[]; best: Measured | null; labelY: number }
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

/**
 * The models beside the line: offered today (`current`, by the lab's own list), released in these days, and no record. In
 * 90 days there is room for all of them. A longer drawing takes those of the newest such day of each lab.
 */
function besides(span: SpanKey, models: readonly Measured[], lines: readonly Measured[], start: string, current: ReadonlySet<string>): Measured[] {
  const open = models.filter((model) => !model.announced && model.on >= start && !!model.id && current.has(model.id) && !lines.includes(model)), newest = open.reduce((day, model) => (model.on > day ? model.on : day), "");
  return (span === "days" ? open : open.filter((model) => model.on === newest)).sort((a, b) => a.on.localeCompare(b.on) || b.score - a.score);
}

export function season(span: SpanKey, labs: SeasonLab[], now: Date, current: ReadonlySet<string> = new Set()): Season {
  const today = now.toISOString().slice(0, 10), to = Date.parse(today) + DAY, known = labs.map(({ provider, label, models }) => { const out = models.filter((model) => model.on <= today); return { provider, label, out, all: records(out) }; });
  const first = Math.min(to, ...known.flatMap((lab) => lab.all.map((model) => Date.parse(model.on))));
  const from = span === "all" ? Date.UTC(new Date(first).getUTCFullYear(), 0, 1) : to - (span === "days" ? SEASON_DAYS : YEAR_DAYS) * DAY, start = new Date(from).toISOString().slice(0, 10);
  const cut = known.map(({ all, out, ...lab }) => ({ ...lab, before: all.filter((model) => model.on < start).at(-1) ?? null, records: all.filter((model) => model.on >= start), others: besides(span, out, all, start, current) }));
  const scores = cut.flatMap((lab) => [...(lab.before ? [lab.before] : []), ...lab.records, ...lab.others]).map((model) => model.score);
  // A little air under the lowest line, so that no lab seems to begin at nothing.
  const low = Math.min(...scores), high = Math.max(...scores), top = scores.length ? Math.ceil((high + 1) / 10) * 10 : 10, floor = scores.length ? round(low - Math.max(2, (high - low) * .18)) : 0;
  return { span, from: new Date(from).toISOString(), to: new Date(to).toISOString(), days: Math.round((to - from) / DAY), floor, top, labs: cut };
}

/** What the slider needs: every model in the drawing at the slider's value for its day, 1 to `days`. */
export interface DayModel { name: string; id: string | null; score: number }
export type OnDay = DayModel & { v: number };
export interface SeasonDays { span: SpanKey; from: string; days: number; labs: { provider: Provider; label: string; before: DayModel | null; records: OnDay[]; /** Beside the line. */ others: OnDay[] }[] }

export function seasonDays({ span, from, days, labs }: Season): SeasonDays {
  const small = ({ name, id, score }: Measured): DayModel => ({ name, id, score }), onDay = (model: Measured): OnDay => ({ ...small(model), v: valueOn({ from, days }, model.on) });
  return { span, from, days, labs: labs.map(({ provider, label, before, records, others }) => ({ provider, label, before: before && small(before), records: records.map(onDay), others: others.map(onDay) })) };
}

/** The best model a lab had on the day of that slider value. */
export const bestAt = ({ before, records }: SeasonDays["labs"][number], value: number): DayModel | null => records.filter((model) => model.v <= value).at(-1) ?? before;

/** The day a slider value stands for: value n is the end of the n-th day, and 0 the evening before the first. */
export const dayAt = ({ from }: Pick<SeasonDays, "from">, value: number) => new Date(Date.parse(from) + (value - 1) * DAY).toISOString().slice(0, 10);

/** The other way round: the slider value of a day. A day outside the drawing is its nearest end. */
export const valueOn = ({ from, days }: Pick<SeasonDays, "from" | "days">, on: string) => clamp(Math.round((Date.parse(on) - Date.parse(from)) / DAY) + 1, 0, days);

/** The slider values on which a model in the drawing came out, in order. */
export const openDays = ({ labs }: SeasonDays) => [...new Set(labs.flatMap((lab) => [...lab.records, ...lab.others].map((model) => model.v)))].sort((a, b) => a - b);

/** The models in the drawing that came out on that day, highest score first. `best`: it was the new best of its lab. */
export const newOn = ({ labs }: SeasonDays, value: number) =>
  labs.flatMap(({ provider, records, others }) => [...records.map((model) => ({ provider, best: true, ...model })), ...others.map((model) => ({ provider, best: false, ...model }))]).filter((model) => model.v === value).sort((a, b) => b.score - a.score);

/** `value` itself, or the nearest day with a release when one lies within `reach` days: on a long span one pixel is several days. */
export function snap(value: number, open: readonly number[], reach: number): number {
  const near = open.reduce((best, day) => (Math.abs(day - value) < Math.abs(best - value) ? day : best), Infinity);
  return Math.abs(near - value) <= reach ? near : value;
}

/**
 * The slider value for a press at `place`, 0 to 1 across the drawing. A mark stands in the middle of its day and a value is
 * the end of its day, so half a day lies between them: without it a press on a mark could open the day before.
 */
export function pressedDay(place: number, days: number, open: readonly number[], reach: number): number {
  const plain = Math.round(clamp(place, 0, 1) * days), near = snap(place * days + .5, open, reach);
  return plain < days && open.includes(near) ? near : plain;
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

/** How many letters of full width a name takes: "i" and "." are narrow. */
const room = (text: string) => [...text].reduce((sum, letter) => sum + (/[ .,:'il1tfjr()-]/.test(letter) ? .62 : 1.06), 0);
/** In the drawing "Opus 5.6" is enough, next to the colour of its lab. "Claude 3" stays whole. */
export const shortName = (name: string) => name.replace(/^Claude (?=\p{L})/u, "");

const monthName = new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" });
type Box = { x: number; y: number; w: number; h: number };
const overlap = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** How the drawing grows: the easing of the cover that slides off its stems, as in season.css. */
export const GROWTH = [0.35, 0.05, 0.3, 1] as const;
/**
 * The moment, as a share of the growth, at which the stems pass a place on the ground. Each mark and name then opens by
 * itself, with a delay. Following one shared number instead would restyle every one of them on every frame.
 */
export function growsAt(place: number): number {
  const [x1, y1, x2, y2] = GROWTH, curve = (a: number, b: number, u: number) => 3 * a * u * (1 - u) ** 2 + 3 * b * u ** 2 * (1 - u) + u ** 3;
  let low = 0, high = 1;
  for (let i = 0; i < 24; i++) { const u = (low + high) / 2; if (curve(y1, y2, u) < place) low = u; else high = u; }
  return Number(curve(x1, x2, high).toFixed(3));
}

/** The drawing: the corners of each line, the marks on it, and the few names there is room for. */
export function seasonPlot({ span: kind, from, to, floor, top, labs }: Season, size: PlotSize): SeasonPlot {
  const start = Date.parse(from), span = Date.parse(to) - start, x0 = size.left, x1 = size.width - size.right, ground = size.height - size.bottom;
  const at = (on: string) => clamp((Date.parse(`${on}T12:00:00Z`) - start) / span, 0, 1), x = (t: number) => x0 + t * (x1 - x0);
  const rise = (score: number) => ground - ((score - floor) / (top - floor)) * (ground - size.top);
  const lines = labs.map(({ before, records }) => {
    const corners = before ? [{ x: x0, y: rise(before.score) }] : [];
    for (const model of records) {
      const here = { x: x(at(model.on)), y: rise(model.score) }, last = corners.at(-1);
      corners.push(...(last ? [{ x: here.x, y: last.y }] : []), here);
    }
    return corners.length ? [...corners, { x: x1, y: corners.at(-1)!.y }] : [];
  });
  const markOf = (model: Measured, best: boolean): Mark => {
    const t = at(model.on);
    return { key: model.key, name: model.name, score: model.score, low: model.low, high: model.high, on: model.on, x: round(x(t)), y: round(rise(model.score)), at: Math.round(t * 1e4) / 1e4, best, label: null };
  };
  const marks = labs.map(({ records }) => records.map((model, n) => markOf(model, n === records.length - 1))), others = labs.map((lab) => lab.others.map((model) => markOf(model, false))), all = [...marks, ...others].flat();

  // The names of the labs at the right end keep a fixed distance, however close the stems end.
  const ends = lines.map((line) => line.at(-1)?.y ?? ground);
  [...ends.keys()].sort((a, b) => ends[b] - ends[a]).reduce((below, i) => (ends[i] = round(Math.min(ends[i], below - size.endGap))), ground + size.endGap - 20);
  const lift = Math.max(0, 18 - Math.min(...ends));
  ends.forEach((y, i) => { ends[i] = round(y + lift); });

  // Few names, each right beside its mark.
  const strokes = lines.flatMap((line) => line.slice(1).map((to, i): Box => ({ x: line[i].x, y: to.y, w: to.x - line[i].x, h: line[i].y - to.y })));
  let taken: Box[] = [];
  const blocked = (room: Box, mark: Mark) => [...taken, ...strokes].some((other) => overlap(room, other)) || all.some((other) => other !== mark && overlap(room, { x: other.x - 5, y: other.y - 5, w: 10, h: 10 }));
  /** `wanted`: a name that is looked for may also stand beside its mark, and that of a new model (`apart`) further off at the end of a thin line. */
  const place = (mark: Mark, wanted = false, apart = Date.parse(mark.on) >= start + span - NEW_DAYS * DAY): Mark["label"] => {
    const text = shortName(mark.name), w = room(text) * size.letter + 4, h = 15, right = Math.max(mark.x + 6, x0 + w), edge = Math.min(right, x1 + 4), far = Math.min(Math.max(mark.x + w / 2, x0 + w), x1 + 4);
    // Up and to the left nothing is in the way of a leader. In the corner behind a step is the free side of the last one.
    const near = [{ x: right - w, y: mark.y - 13 - h / 2 - 4 }, { x: mark.x + 8, y: mark.y + 7 }];
    const more = [{ x: edge - w, y: mark.y - 24.5 }, { x: mark.x - 11 - w, y: mark.y - h / 2 }, { x: mark.x + 11, y: mark.y - h / 2 }, { x: edge - w, y: mark.y + 9 }, ...(apart ? [22, 34, 46, 60, 76, 92] : []).flatMap((d) => [0, 8].flatMap((aside) => [{ x: far - w, y: mark.y - 24.5 - d, aside }, { x: far - w, y: mark.y + 9 + d, aside }]))];
    for (const spot of wanted ? [...near, ...more] : near) {
      const box = { x: spot.x, y: spot.y, w, h };
      if (box.y < 0 || box.y + h > ground - 6 || box.x < x0 - 4 || box.x + w > x1 + 4) continue;
      const clear = { x: box.x - 6, y: box.y - 3, w: w + 12, h: h + 6 };
      if (blocked(clear, mark)) continue;
      // The thin line goes straight up or down, or first a little aside where another mark is in the way. It touches nothing.
      const off = mark.best ? 9 : 6, up = box.y < mark.y, aside = "aside" in spot ? spot.aside ? Math.min(mark.x + off + 2, x1 + 5) - mark.x : 0 : null;
      if (aside !== null && aside !== 0 && aside < off) continue;
      const from = aside === null ? 0 : aside ? mark.y : mark.y + (up ? -off : off), to = up ? box.y + h + 1 : box.y - 1;
      const lane = aside === null ? null : { x: mark.x + aside - 1, y: Math.min(from, to), w: 2, h: Math.abs(to - from) };
      if (lane && (lane.x < box.x || lane.x > box.x + w || blocked(lane, mark))) continue;
      taken.push(clear, ...(lane ? [lane] : []));
      const leader = aside === null ? null : aside ? `M${off} 0H${round(aside)}V${round(to - mark.y)}` : `M0 ${up ? -off : off}V${round(to - mark.y)}`;
      return { text, ...(box.x < mark.x ? { x: round(box.x + w), y: round(box.y + h / 2), anchor: "end" as const } : { x: round(box.x), y: round(box.y + h / 2), anchor: "start" as const }), leader };
    }
    return null;
  };
  // What a visitor looks for first: the best model of each lab, and then the newest ones beside the lines. From left to right
  // the names lie best. Where that leaves none for the newest, those come first: the other labs' best are named beside the drawing too.
  const best = marks.flat().filter((one) => one.best).sort((a, b) => a.at - b.at || a.y - b.y), beside = others.flat().sort((a, b) => b.at - a.at || a.y - b.y), newest = best.at(-1);
  const nameAll = (order: Mark[]) => { taken = []; for (const mark of order) mark.label = place(mark, true); };
  nameAll([...best, ...beside]);
  if (newest && !(newest.label && (!beside[0] || beside[0].label))) nameAll([newest, ...beside, ...best.slice(0, -1).reverse()]);
  // First the models that took the lead, the largest step first. In 90 days there is room for the others too.
  let lead = Math.max(0, ...labs.map((lab) => lab.before?.score ?? 0));
  const steps = marks.flat().sort((a, b) => a.on.localeCompare(b.on) || b.score - a.score).map((mark) => { const step = mark.score - lead; lead = Math.max(lead, mark.score); return { mark, step }; });
  let names = Math.floor((x1 - x0) / size.share);
  for (const { mark } of steps.filter(({ mark, step }) => !mark.best && (step > 0 || kind === "days")).sort((a, b) => b.step - a.step)) if (names && (mark.label = place(mark))) names--;
  // A lab that never led may have no name by now, and nothing would say whose line that is: it gets one, at its own largest step with room.
  marks.forEach((own, i) => {
    if ([...own, ...others[i]].some((mark) => mark.label)) return;
    const rises = own.map((mark, n) => ({ mark, step: mark.score - (own[n - 1] ?? labs[i].before ?? mark).score })).sort((a, b) => b.step - a.step);
    for (const [wanted, apart] of [[false, false], [true, false], [true, true]]) for (const { mark } of rises) if ((mark.label = place(mark, wanted, apart))) return;
  });

  const step = top - floor > 50 ? 20 : 10;
  return {
    width: size.width, height: size.height, left: x0, right: x1, ground,
    stems: labs.map((lab, i) => ({ provider: lab.provider, label: lab.label, path: lines[i].map((corner, n) => `${n ? "L" : "M"}${round(corner.x)} ${round(corner.y)}`).join(""), marks: marks[i], others: others[i], best: lab.records.at(-1) ?? lab.before, labelY: ends[i] })),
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
