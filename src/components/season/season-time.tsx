"use client";

import { useRef, useState } from "react";
import { Slider } from "@/components/ui/controls";
import Link from "next/link";
import { getProviderMeta, getProviderStyle } from "@/lib/provider-meta";
import { SEASON_DAYS, type Season } from "@/lib/season";

const DAY = 86_400_000;
const long = new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", timeZone: "UTC" });

/** The ground line of the chart is a slider: dragging it back lets the season shrink to that day. */
export function SeasonTime({ season, rest }: { season: Season; rest: string }) {
  const slider = useRef<HTMLInputElement>(null);
  const [day, setDay] = useState(SEASON_DAYS);
  const start = Date.parse(season.from), until = start + day * DAY, today = day === SEASON_DAYS;
  const key = new Date(until).toISOString().slice(0, 10);

  const events = season.labs.flatMap((lab) => [
    ...lab.launches.filter((launch) => launch.on === key).map((launch) => ({ provider: lab.provider, kind: "New model", name: launch.name, href: `/models/${launch.id}` })),
    ...lab.releases.filter((release) => release.at.slice(0, 10) === key).slice(-1).map((release) => ({ provider: lab.provider, kind: "Release", name: `${lab.tool} ${release.version}`, href: `/${lab.provider}/releases` })),
  ]);
  const spoken = today ? `Today. ${rest}` : `${long.format(until)}. ${events.length ? events.map((e) => `${e.kind}: ${e.name}`).join(". ") : "No release on this day"}.`;

  function move(value: number) {
    setDay(value);
    const figure = slider.current?.closest<HTMLElement>("[data-season]");
    if (!figure) return;
    figure.dataset.held = "true";
    figure.style.setProperty("--t", String(value / SEASON_DAYS));
    const end = value === SEASON_DAYS ? Infinity : Date.parse(new Date(start + value * DAY).toISOString().slice(0, 10)) + DAY;
    for (const lab of season.labs) {
      const count = lab.releases.filter((release) => Date.parse(release.at) < end).length;
      figure.querySelectorAll(`[data-season-count="${lab.provider}"]`).forEach((el) => { el.textContent = String(count); });
    }
  }

  return (
    <div className="season-time">
      <Slider ref={slider} share={day / SEASON_DAYS} min={0} max={SEASON_DAYS} step={1} value={day} aria-label="Go back in time" aria-valuetext={spoken}
        onChange={(event) => move(Number(event.target.value))} />
      <div className="season-day">
        <p className="season-date">{today ? "Today" : long.format(until)}</p>
        {today ? <p className="season-rest">{rest} <span>Drag the seed to go back in time.</span></p>
          : events.length === 0 ? <p className="season-rest">No release on this day.</p>
          : <ul>{events.map((event) => <li key={event.name} style={getProviderStyle(event.provider)}><Link href={event.href}><span className="provider-dot" aria-hidden />{event.name}<small>{event.kind === "New model" ? "new model" : getProviderMeta(event.provider).label}</small></Link></li>)}</ul>}
      </div>
    </div>
  );
}
