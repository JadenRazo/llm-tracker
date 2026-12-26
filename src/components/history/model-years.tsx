import Link from "next/link";
import { getProviderMeta, getProviderStyle } from "@/lib/provider-meta";
import { landmarks, type TimelineYear } from "@/lib/model-timeline";
import { getLineup } from "@/lib/lineup/read";
import { PROVIDERS } from "@/lib/providers";
import "./history.css";

const day = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }), month = new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" });

/** Years, days and the models of each day, newest first. The models that carry a ring in the chart carry it here too. */
export async function ModelYears({ years }: { years: TimelineYear[] }) {
  const all = years.flatMap((year) => year.days.flatMap((day) => day.models)).filter((model) => !model.announced);
  const ringed = new Set([
    ...PROVIDERS.flatMap((provider) => landmarks(all.filter((model) => model.provider === provider)).map((model) => model.id)),
    ...(await getLineup() ?? []).flatMap((lineup) => lineup.entries.filter((entry) => entry.flagship).map((entry) => entry.model.id)),
  ]);
  return <>
    <p className="history-rings"><span className="history-ring" aria-hidden />A ring marks the first of a new number, and today’s flagships.</p>
    {years.filter((year) => year.days.length > 0).map((year) => (    <section key={year.year} id={`y-${year.year}`} className="history-year" aria-labelledby={`y-${year.year}-name`}>
      <h2 id={`y-${year.year}-name`}>{year.year} <small>{year.count} {year.count === 1 ? "model" : "models"}</small></h2>
      <ol>
        {year.days.map(({ on, models }) => (
          <li key={on} id={`d-${on}`}>
            <time dateTime={on}>{on.length === 7 ? <>{month.format(new Date(`${on}-01T00:00:00Z`))} <small>day not published</small></> : day.format(new Date(`${on}T00:00:00Z`))}</time>
            <ul>
              {models.map((model) => (
                <li key={model.id} className={ringed.has(model.id) ? "is-ringed" : undefined} style={getProviderStyle(model.provider)} data-model-id={model.id}>
                  <Link href={`/models/${model.id}`} prefetch={false}><span className={ringed.has(model.id) ? "history-ring" : "provider-dot"} aria-hidden /><span className="sr-only">{getProviderMeta(model.provider).label}: </span>{model.name}</Link>
                  {model.status && <small>{model.status}</small>}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ol>
    </section>
    ))}
  </>;
}
