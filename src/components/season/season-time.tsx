"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Slider } from "@/components/ui/controls";
import Link from "next/link";
import { getProviderStyle } from "@/lib/provider-meta";
import { keep, readKept } from "@/lib/kept-state";
import { bestAt, dayAt, newOn, openDays, pressedDay, shortName, snap, standing, valueOn, type SeasonDays } from "@/lib/season";

const dated = new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
/** How near a pointer has to come to a release to be set on it. */
const REACH_PX = 7;
/** Two marks this near to each other look like one: the one on top. */
const COVERED_PX = 2;
const useBrowserLayoutEffect = typeof window === "undefined" ? () => {} : useLayoutEffect;
/** The last marks open for this long after the stems have arrived (season.css). */
const LAST_MARK_MS = 300;
/** The ground line of the chart is a slider: dragging it back, or dragging across the drawing, lets the stems shrink to that day. */
export function SeasonTime({ season }: { season: SeasonDays }) {
  const { days, from, labs, span } = season;
  const slider = useRef<HTMLInputElement>(null);
  const [day, setDay] = useState(days);
  /** The slider speaks for itself. The two buttons beside it do not, so what they changed is said here. */
  const [stepped, setStepped] = useState(false);
  const open = useMemo(() => openDays(season), [season]);
  const today = day === days, date = dated.format(new Date(`${dayAt(season, day)}T00:00:00Z`));

  const here = newOn(season, day), named = (models: typeof here) => models.map((model) => `${model.name} ${Math.round(model.score)}`).join(", ");
  const bests = named(here.filter((model) => model.best)), others = named(here.filter((model) => !model.best));
  const before = open.filter((value) => value < day).pop(), after = open.find((value) => value > day);
  const best = labs.map((lab) => ({ provider: lab.provider, label: lab.label, model: bestAt(lab, day) })).sort((a, b) => (b.model?.score ?? 0) - (a.model?.score ?? 0));
  const rest = standing(best.flatMap(({ model }) => model ?? []), !today) || "No model had a score yet.";
  const spoken = today ? `Today. ${rest}` : `${date}. ${bests && `New best: ${bests}. `}${others && `${bests ? "Also new" : "New"}: ${others}. `}${rest}`;

  function move(value: number, byButton = false) {
    setDay(value);
    setStepped(byButton);
    // The day itself, because the same number is another day tomorrow. Today stays today.
    keep(span, value === days ? null : dayAt(season, value));
    const figure = slider.current?.closest<HTMLElement>("[data-season]");
    if (!figure) return;
    figure.dataset.held = "true";
    figure.style.setProperty("--t", String(value / days));
    for (const lab of labs) {
      const best = bestAt(lab, value);
      figure.querySelectorAll(`[data-season-score="${lab.provider}"]`).forEach((el) => { el.textContent = best ? String(Math.round(best.score)) : ""; });
      figure.querySelectorAll(`[data-season-best="${lab.provider}"]`).forEach((el) => { el.textContent = best ? best.name : "no model yet"; });
    }
  }
  const near = (value: number, width: number) => (value >= days ? value : snap(value, open, (REACH_PX / width) * days));

  const back = useRef(move);
  // Once grown, the drawing stays: turning a tablet shows the other of the two drawings, which would grow again from nothing.
  // And the first one a visitor sees takes its time; those after it answer to a press, so they are quick.
  useBrowserLayoutEffect(() => {
    const figure = slider.current?.closest<HTMLElement>("[data-season]"), stage = figure?.parentElement;
    if (!figure || !stage) return;
    const kept = readKept<unknown>(span);
    if (typeof kept === "string") back.current(valueOn({ from, days }, kept));
    let timer = 0;
    const settle = () => { timer = window.setTimeout(() => { figure.dataset.grown = "true"; }, LAST_MARK_MS); };
    const grown = (event: AnimationEvent) => { if (event.animationName === "season-grow") settle(); };
    figure.addEventListener("animationend", grown);
    // With late scripts the drawing may be complete already, and its end is not announced again.
    if (!figure.getAnimations({ subtree: true }).some((one) => one.playState !== "finished" && (one as CSSAnimation).animationName === "season-grow")) settle();
    return () => { clearTimeout(timer); figure.removeEventListener("animationend", grown); stage.dataset.again = "true"; };
  }, [span, days, from]);

  // The whole drawing answers to a press or a sideways drag, not only the seed. A finger that moves up or down still scrolls the page.
  const latest = useRef({ day, move, open });
  useEffect(() => { latest.current = { day, move, open }; });
  useEffect(() => {
    const plots = slider.current?.closest("[data-season]")?.querySelectorAll<HTMLElement>("[data-season-plot]") ?? [];
    const stop = new AbortController(), { signal } = stop;
    for (const plot of plots) {
      let from: { id: number; x: number; day: number; mouse: boolean; dragging: boolean } | null = null;
      const set = (clientX: number) => {
        const box = plot.getBoundingClientRect(), edge = (name: string) => parseFloat(plot.style.getPropertyValue(name)) / 100 * box.width, x0 = edge("--x0"), width = edge("--x1") - x0;
        latest.current.move(pressedDay((clientX - box.left - x0) / width, days, latest.current.open, (REACH_PX / width) * days));
      };
      // Where marks lie on each other, the one meant is the one whose middle is nearest, not the one on top.
      // Only when both middles are nearly the same does the one on top count: the other cannot be seen there.
      const markAt = (event: PointerEvent) => {
        if (!(event.target as Element).closest("[data-tip]")) return null;
        const marks = [...plot.querySelectorAll<SVGElement>("[data-tip]")].map((mark) => { const box = mark.querySelector(".season-reach")!.getBoundingClientRect(); return { mark, x: box.left + box.width / 2, y: box.top + box.height / 2 }; });
        const apart = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y), at = { x: event.clientX, y: event.clientY };
        const nearest = marks.reduce((a, b) => (apart(b, at) < apart(a, at) ? b : a));
        return marks.findLast((one) => apart(one, nearest) < COVERED_PX)!.mark;
      };
      const press = (event: PointerEvent) => { const mark = markAt(event); if (mark) latest.current.move(Number(mark.dataset.day)); else set(event.clientX); };
      // The browser took the gesture for a scroll, or a second finger makes it a zoom: neither chooses a day.
      const undo = () => { if (from?.mouse || from?.dragging) latest.current.move(from.day); from = null; };
      // In Safari a drag that leaves the drawing selects the text beside it, unless the press itself is taken.
      plot.addEventListener("mousedown", (event) => { if (!(event.target as Element).closest("a")) event.preventDefault(); }, { signal });
      plot.addEventListener("pointerdown", (event) => {
        if (!event.isPrimary) return undo();
        if (event.button !== 0 || (event.target as Element).closest("a")) return;
        from = { id: event.pointerId, x: event.clientX, day: latest.current.day, mouse: event.pointerType === "mouse", dragging: false };
        if (from.mouse) { plot.setPointerCapture(event.pointerId); press(event); }
      }, { signal });
      plot.addEventListener("pointermove", (event) => {
        if (event.pointerId !== from?.id) return;
        if (!from.dragging && Math.abs(event.clientX - from.x) < (from.mouse ? 3 : 8)) return;
        from.dragging = true;
        set(event.clientX);
      }, { signal });
      plot.addEventListener("pointerup", (event) => { if (event.pointerId === from?.id) { if (!from.dragging && !from.mouse) press(event); from = null; } }, { signal });
      // A mouse resting on a mark is told which model it is.
      const tip = plot.querySelector<HTMLElement>(".season-tip")!;
      plot.addEventListener("pointerover", (event) => {
        const mark = event.pointerType === "mouse" ? markAt(event) : null;
        tip.hidden = !mark;
        if (!mark) return;
        const at = mark.querySelector(".season-reach")!.getBoundingClientRect(), box = plot.getBoundingClientRect(), x = at.left + at.width / 2 - box.left, words = mark.dataset.tip!.split("|");
        [...tip.children].forEach((el, i) => { el.textContent = words[i]; });
        tip.style.left = `${x}px`; tip.style.top = `${at.top - box.top}px`;
        tip.dataset.side = x < 110 ? "right" : x > box.width - 110 ? "left" : "";
      }, { signal });
      plot.addEventListener("pointerleave", () => { tip.hidden = true; }, { signal });
      plot.addEventListener("pointercancel", (event) => { if (event.pointerId === from?.id) undo(); }, { signal });
    }
    return () => stop.abort();
  }, [days]);

  // One key press goes to the next release: over some years a day at a time would take a thousand of them.
  function step(event: KeyboardEvent) {
    const to = ["ArrowLeft", "ArrowDown"].includes(event.key) ? before : ["ArrowRight", "ArrowUp"].includes(event.key) ? after ?? days : undefined;
    if (to === undefined) return;
    event.preventDefault();
    move(to);
  }

  return (
    <div className="season-time">
      <Slider ref={slider} share={day / days} min={0} max={days} step={1} value={day} aria-label="Go back in time" aria-valuetext={spoken}
        onKeyDown={step} onChange={(event) => move(near(Number(event.target.value), event.target.clientWidth))} />
      <div className="season-day">
        <div className="season-steps">
          <button type="button" aria-label="Previous release" aria-disabled={before === undefined} onClick={() => before !== undefined && move(before, true)}><ChevronLeft size={20} aria-hidden /></button>
          <button type="button" aria-label="Next release" aria-disabled={today} onClick={() => !today && move(after ?? days, true)}><ChevronRight size={20} aria-hidden /></button>
        </div>
        <p className="sr-only" role="status">{stepped && spoken}</p>
        <p className="season-date">{today ? "Today" : date}</p>
        <p className="season-new">
          {today ? "Drag across the chart to go back in time." : here.length === 0 ? "No new best model on this day."
            : <>New: {here.map((model) => { const inside = <><span className="provider-dot" aria-hidden />{shortName(model.name)} <b>{Math.round(model.score)}</b></>; return model.id ? <Link key={model.name} href={`/models/${model.id}`} prefetch={false} style={getProviderStyle(model.provider)}>{inside}</Link> : <span key={model.name} style={getProviderStyle(model.provider)}>{inside}</span>; })}</>}
        </p>
      </div>
      <ol className="season-standing">
        {best.map(({ provider, label, model }) => { const inside = <><span className="provider-dot" aria-hidden />{model?.name ?? `${label}: no model yet`} <b>{model && Math.round(model.score)}</b></>; return <li key={provider} style={getProviderStyle(provider)}>{model?.id ? <Link href={`/models/${model.id}`} prefetch={false}>{inside}</Link> : <span>{inside}</span>}</li>; })}
      </ol>
    </div>
  );
}
