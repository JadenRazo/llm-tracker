"use client";

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Slider } from "@/components/ui/controls";
import Link from "next/link";
import { getProviderMeta, getProviderStyle } from "@/lib/provider-meta";
import { dayAnchor, dayAt, openDays, snap, type SeasonDays } from "@/lib/season";

const long = new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", timeZone: "UTC" });
const dated = new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
/** How near a pointer has to come to a release to be set on it. */
const REACH_PX = 7;
/** More models than this on one day become a link to the list, so the line keeps its height. */
const SHOWN = 3;

/** The ground line of the chart is a slider: dragging it back, or dragging across the drawing, lets the stems shrink to that day. */
export function SeasonTime({ season, rest }: { season: SeasonDays; rest: string }) {
  const { days, labs, span } = season, tools = span === "days";
  const slider = useRef<HTMLInputElement>(null);
  const [day, setDay] = useState(days);
  const open = useMemo(() => openDays(season), [season]);
  const today = day === days, key = dayAt(season, day), date = (tools ? long : dated).format(new Date(`${key}T00:00:00Z`));

  const on = (value: number) => labs.flatMap((lab) => [
    ...lab.rings.filter((ring) => ring.v === value).map((ring) => ({ provider: lab.provider, name: ring.name, note: "new model", href: `/models/${ring.id}` })),
    ...(tools ? lab.steps.filter((step) => step.v === value).slice(-1).map((step) => ({ provider: lab.provider, name: `${lab.label} ${step.name}`, note: getProviderMeta(lab.provider).label, href: `/${lab.provider}/releases` }))
      : lab.steps.filter((step) => step.v === value).map((step) => ({ provider: lab.provider, name: step.name, note: step.month ? "day not published" : "", href: `/models/${step.id}` }))),
  ]);
  const here = on(day), before = open.filter((value) => value < day).pop(), after = open.find((value) => value > day);
  // Over years most days are empty, so an empty one names what was newest then.
  const last = !tools && !today && !here.length && before ? on(before) : [], events = here.length ? here : last;
  const some = tools || events.length <= SHOWN ? events : events.slice(0, SHOWN - 1);
  const names = events.map((event) => event.name).join(", ");
  const spoken = today ? `Today. ${rest}` : `${date}. ${here.length ? names : last.length ? `Newest by then: ${names}, ${dated.format(new Date(`${dayAt(season, before!)}T00:00:00Z`))}` : "No release on this day"}.`;

  function move(value: number) {
    setDay(value);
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

  // The whole drawing answers to a press or a sideways drag, not only the seed. A finger that moves up or down still scrolls the page.
  const latest = useRef<(value: number, width: number) => void>(() => {});
  useEffect(() => { latest.current = (value, width) => move(near(value, width)); });
  useEffect(() => {
    const plots = slider.current?.closest("[data-season]")?.querySelectorAll<HTMLElement>("[data-season-plot]") ?? [];
    const stop = new AbortController(), { signal } = stop;
    for (const plot of plots) {
      let from: { id: number; x: number; y: number; dragging: boolean } | null = null;
      const set = (clientX: number) => {
        const box = plot.getBoundingClientRect(), edge = (name: string) => parseFloat(plot.style.getPropertyValue(name)) / 100 * box.width, x0 = edge("--x0"), width = edge("--x1") - x0;
        latest.current(Math.round(Math.min(1, Math.max(0, (clientX - box.left - x0) / width)) * days), width);
      };
      plot.addEventListener("pointerdown", (event) => {
        if (event.button !== 0 || !event.isPrimary || (event.target as Element).closest("a")) return;
        from = { id: event.pointerId, x: event.clientX, y: event.clientY, dragging: event.pointerType === "mouse" };
        if (from.dragging) { plot.setPointerCapture(event.pointerId); set(event.clientX); }
      }, { signal });
      plot.addEventListener("pointermove", (event) => {
        if (event.pointerId !== from?.id) return;
        if (!from.dragging && Math.abs(event.clientX - from.x) < 8) return;
        from.dragging = true;
        set(event.clientX);
      }, { signal });
      plot.addEventListener("pointerup", (event) => { if (event.pointerId === from?.id) { if (!from.dragging) set(event.clientX); from = null; } }, { signal });
      plot.addEventListener("pointercancel", () => { from = null; }, { signal });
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
          <button type="button" aria-label="Previous release" disabled={before === undefined} onClick={() => before !== undefined && move(before)}><ChevronLeft size={20} aria-hidden /></button>
          <button type="button" aria-label="Next release" disabled={today} onClick={() => move(after ?? days)}><ChevronRight size={20} aria-hidden /></button>
        </div>
        <p className="season-date">{today ? "Today" : date}</p>
        {today ? <p className="season-rest">{rest} <span>{tools ? "Drag the seed to go back in time." : "Drag the seed, or press anywhere on the chart, to see which."}</span></p>
          : events.length === 0 ? <p className="season-rest">No release on this day.</p>
          : <ul>
            {last.length > 0 && <li className="season-last">Newest by then:</li>}
            {some.map((event) => <li key={event.href + event.name} style={getProviderStyle(event.provider)}><Link href={event.href} prefetch={false}><span className="provider-dot" aria-hidden />{event.name}{event.note && <small>{event.note}</small>}</Link></li>)}
            {some.length < events.length && <li><Link href={dayAnchor(dayAt(season, here.length ? day : before!))} prefetch={false}>{events.length - some.length} more</Link></li>}
          </ul>}
      </div>
    </div>
  );
}
