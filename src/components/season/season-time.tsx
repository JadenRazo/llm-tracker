"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Slider } from "@/components/ui/controls";
import Link from "next/link";
import { getProviderStyle } from "@/lib/provider-meta";
import { keep, readKept } from "@/lib/kept-state";
import { dayAnchor, dayAt, openDays, snap, type SeasonDays } from "@/lib/season";

const long = new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", timeZone: "UTC" });
const dated = new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
/** How near a pointer has to come to a release to be set on it. */
const REACH_PX = 7;
const useBrowserLayoutEffect = typeof window === "undefined" ? () => {} : useLayoutEffect;
/** The last marks open for this long after the stems have arrived (season.css). */
const LAST_MARK_MS = 300;
/** Google tells some models of one name apart by their ID. In the line of one day the name is enough. */
const short = (name: string) => name.replace(/ \([a-z0-9][a-z0-9.-]+\)$/, "");
/** More models than this on one day become a link to the list, so the line keeps its height. */
const SHOWN = 3;

/** The ground line of the chart is a slider: dragging it back, or dragging across the drawing, lets the stems shrink to that day. */
export function SeasonTime({ season, rest }: { season: SeasonDays; rest: string }) {
  const { days, labs, span } = season, tools = span === "days";
  const slider = useRef<HTMLInputElement>(null);
  const [day, setDay] = useState(days);
  /** The slider speaks for itself. The two buttons beside it do not, so what they changed is said here. */
  const [stepped, setStepped] = useState(false);
  const open = useMemo(() => openDays(season), [season]);
  const today = day === days, key = dayAt(season, day), date = (tools ? long : dated).format(new Date(`${key}T00:00:00Z`));

  const on = (value: number) => labs.flatMap((lab) => [
    ...lab.rings.filter((ring) => ring.v === value).map((ring) => ({ provider: lab.provider, name: short(ring.name), note: "new model", href: `/models/${ring.id}` })),
    ...(tools ? lab.steps.filter((step) => step.v === value).slice(-1).map((step) => ({ provider: lab.provider, name: `${lab.label} ${step.name}`, note: "", href: `/${lab.provider}/releases` }))
      : lab.steps.filter((step) => step.v === value).map((step) => ({ provider: lab.provider, name: short(step.name), note: step.month ? "day not published" : "", href: `/models/${step.id}` }))),
  ]);
  const here = on(day), before = open.filter((value) => value < day).pop(), after = open.find((value) => value > day);
  // Over years most days are empty, so an empty one names what was newest then.
  const last = !tools && !today && !here.length && before ? on(before) : [], events = here.length ? here : last;
  const some = tools || events.length <= SHOWN ? events : events.slice(0, SHOWN - 1);
  const names = events.map((event) => event.name).join(", ");
  const spoken = today ? `Today. ${rest}` : `${date}. ${here.length ? names : last.length ? `Newest by then: ${names}, ${dated.format(new Date(`${dayAt(season, before!)}T00:00:00Z`))}` : "No release on this day"}.`;

  function move(value: number, byButton = false) {
    setDay(value);
    setStepped(byButton);
    keep(span, value);
    const figure = slider.current?.closest<HTMLElement>("[data-season]");
    if (!figure) return;
    figure.dataset.held = "true";
    figure.style.setProperty("--t", String(value / days));
    for (const lab of labs) {
      const count = String(lab.steps.filter((step) => step.v <= value).length);
      figure.querySelectorAll(`[data-season-count="${lab.provider}"]`).forEach((el) => { el.textContent = count; });
    }
  }
  const near = (value: number, width: number) => (tools || value >= days ? value : snap(value, open, (REACH_PX / width) * days));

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
      plot.addEventListener("pointercancel", (event) => { if (event.pointerId === from?.id) undo(); }, { signal });
    }
    return () => stop.abort();
  }, [days]);

  // One key press goes to the next release: over eight years a day at a time would take 3,000 of them.
  function step(event: KeyboardEvent) {
    const to = tools ? undefined : ["ArrowLeft", "ArrowDown"].includes(event.key) ? before : ["ArrowRight", "ArrowUp"].includes(event.key) ? after ?? days : undefined;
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
        {today ? <p className="season-rest">{rest} <span>{tools ? "Drag the seed to go back in time." : "Drag the seed, or press anywhere on the chart, to see which."}</span></p>
          : events.length === 0 ? <p className="season-rest">No release on this day.</p>
          : <ul>
            {last.length > 0 && <li className="season-last">Newest by then:</li>}
            {some.map((event) => <li key={event.href + event.name} style={getProviderStyle(event.provider)}><Link href={event.href} prefetch={false}><span className="provider-dot" aria-hidden />{event.name}{event.note && <small>{event.note}</small>}</Link></li>)}
            {some.length < events.length && <li><a href={dayAnchor(dayAt(season, here.length ? day : before!))}>{events.length - some.length} more</a></li>}
          </ul>}
      </div>
    </div>
  );
}
