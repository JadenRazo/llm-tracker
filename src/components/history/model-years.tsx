import Link from "next/link";
import { getProviderMeta, getProviderStyle } from "@/lib/provider-meta";
import type { TimelineYear } from "@/lib/model-timeline";
import "./history.css";

const day = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }), month = new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" });

/** Years, days and the models of each day, newest first. */
export function ModelYears({ years }: { years: TimelineYear[] }) {
  return years.filter((year) => year.days.length > 0).map((year) => (
    <section key={year.year} id={`y-${year.year}`} className="history-year" aria-labelledby={`y-${year.year}-name`}>
      <h2 id={`y-${year.year}-name`}>{year.year} <small>{year.count} {year.count === 1 ? "model" : "models"}</small></h2>
      <ol>
        {year.days.map(({ on, models }) => (
          <li key={on} id={`d-${on}`}>
            <time dateTime={on}>{on.length === 7 ? <>{month.format(new Date(`${on}-01T00:00:00Z`))} <small>day not published</small></> : day.format(new Date(`${on}T00:00:00Z`))}</time>
            <ul>
              {models.map((model) => (
                <li key={model.id} style={getProviderStyle(model.provider)} data-model-id={model.id}>
                  <Link href={`/models/${model.id}`} prefetch={false}><span className="provider-dot" aria-hidden /><span className="sr-only">{getProviderMeta(model.provider).label}: </span>{model.name}</Link>
                  {model.status && <small>{model.status}</small>}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ol>
    </section>
  ));
}
