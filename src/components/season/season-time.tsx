"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Slider } from "@/components/ui/controls";
import Link from "next/link";
import { getProviderStyle } from "@/lib/provider-meta";
import { keep, readKept } from "@/lib/kept-state";
import { bestAt, dayAnchor, dayAt, openDays, snap, standing, type SeasonDays } from "@/lib/season";

const dated = new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
/** How near a pointer has to come to a release to be set on it. */
const REACH_PX = 7;
const useBrowserLayoutEffect = typeof window === "undefined" ? () => {} : useLayoutEffect;
/** The last marks open for this long after the stems have arrived (season.css). */
const LAST_MARK_MS = 300;
/** More models than this on one day become a link to the list, so the line keeps its height. */
const SHOWN = 3;

/** The ground line of the chart is a slider: dragging it back, or dragging across the drawing, lets the stems shrink to that day. */
export function SeasonTime({ season }: { season: SeasonDays }) {
  const { days, labs, span } = season;
  const slider = useRef<HTMLInputElement>(null);
  const [day, setDay] = useState(days);
  /** The slider speaks for itself. The two buttons beside it do not, so what they changed is said here. */
  const [stepped, setStepped] = useState(false);
  const open = useMemo(() => openDays(season), [season]);
  const today = day === days, key = dayAt(season, day), date = dated.format(new Date(`${key}T00:00:00Z`));

  // The best of the day first. A model that is only announced comes last.
  const on = (value: number) => labs.flatMap((lab) => lab.models.filter((model) => model.v === value).map((model) => ({ provider: lab.provider, name: model.name, score: model.score, points: Math.round(model.score), href: model.id && `/models/${model.id}`, late: !!model.announced })))
    .sort((a, b) => Number(a.late) - Number(b.late) || b.score - a.score);
  const here = on(day), before = open.filter((value) => value < day).pop(), after = open.find((value) => value > day);
  const some = today ? [] : here.length <= SHOWN ? here : here.slice(0, SHOWN - 1);
  const names = here.map((event) => `${event.name} ${event.points}${event.late ? ", announced" : ""}`).join(", ");
  const rest = standing(labs.flatMap((lab) => bestAt(lab, day) ?? []), !today) || "No model had a score yet.";
  const spoken = today ? `Today. ${rest}` : `${date}. ${here.length ? `New: ${names}. ` : ""}${rest}`;

  function move(value: number, byButton = false) {
    setDay(value);
    setStepped(byButton);
    keep(span, value);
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
    const kept = readKept<number>(span);
    if (kept !== undefined && kept !== days) back.current(kept);
    let timer = 0;
    const settle = () => { timer = window.setTimeout(() => { figure.dataset.grown = "true"; }, LAST_MARK_MS); };
    const grown = (event: AnimationEvent) => { if (event.animationName === "season-grow") settle(); };
    figure.addEventListener("animationend", grown);
    // With late scripts the drawing may be complete already, and its end is not announced again.
    if (!figure.getAnimations({ subtree: true }).some((one) => one.playState !== "finished" && (one as CSSAnimation).animationName === "season-grow")) settle();
    return () => { clearTimeout(timer); figure.removeEventListener("animationend", grown); stage.dataset.again = "true"; };
  }, [span, days]);

  // The whole drawing answers to a press or a sideways drag, not only the seed. A finger that moves up or down still scrolls the page.
  const latest = useRef({ day, move, near });
  useEffect(() => { latest.current = { day, move, near }; });
  useEffect(() => {
    const plots = slider.current?.closest("[data-season]")?.querySelectorAll<HTMLElement>("[data-season-plot]") ?? [];
    const stop = new AbortController(), { signal } = stop;
    for (const plot of plots) {
      let from: { id: number; x: number; day: number; dragging: boolean } | null = null;
      const set = (clientX: number) => {
        const box = plot.getBoundingClientRect(), edge = (name: string) => parseFloat(plot.style.getPropertyValue(name)) / 100 * box.width, x0 = edge("--x0"), width = edge("--x1") - x0;
        latest.current.move(latest.current.near(Math.round(Math.min(1, Math.max(0, (clientX - box.left - x0) / width)) * days), width));
      };
      // The browser took the gesture for a scroll, or a second finger makes it a zoom: neither chooses a day.
      const undo = () => { if (from?.dragging) latest.current.move(from.day); from = null; };
      // In Safari a drag that leaves the drawing selects the text beside it, unless the press itself is taken.
      plot.addEventListener("mousedown", (event) => { if (!(event.target as Element).closest("a")) event.preventDefault(); }, { signal });
      plot.addEventListener("pointerdown", (event) => {
        if (!event.isPrimary) return undo();
        if (event.button !== 0 || (event.target as Element).closest("a")) return;
        from = { id: event.pointerId, x: event.clientX, day: latest.current.day, dragging: event.pointerType === "mouse" };
        if (from.dragging) { plot.setPointerCapture(event.pointerId); set(event.clientX); }
      }, { signal });
      plot.addEventListener("pointermove", (event) => {
        if (event.pointerId !== from?.id) return;
        if (!from.dragging && Math.abs(event.clientX - from.x) < 8) return;
        from.dragging = true;
        set(event.clientX);
      }, { signal });
      plot.addEventListener("pointerup", (event) => { if (event.pointerId === from?.id) { if (!from.dragging) set(event.clientX); from = null; } }, { signal });
      // A mouse resting on a mark is told which model it is.
      const tip = plot.querySelector<HTMLElement>(".season-tip")!;
      plot.addEventListener("pointerover", (event) => {
        const mark = event.pointerType === "mouse" ? (event.target as Element).closest<SVGElement>("[data-tip]") : null;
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
        {some.length > 0 && <ul>
          {some.map((event) => { const inside = <><span className="provider-dot" aria-hidden />{event.name} <small>{event.points}{event.late && <span>, announced</span>}</small></>; return <li key={event.name} style={getProviderStyle(event.provider)}>{event.href ? <Link href={event.href} prefetch={false}>{inside}</Link> : <span>{inside}</span>}</li>; })}
          {some.length < here.length && <li><a href={dayAnchor(key)}>{here.length - some.length} more</a></li>}
        </ul>}
        <p className="season-rest">{rest}{today && <span> Drag the seed, or press anywhere on the chart, to go back in time.</span>}</p>
      </div>
    </div>
  );
}
