import Link from "next/link";
import { getProviderMeta, getProviderStyle } from "@/lib/provider-meta";
import { landmarks, type TimelineModel, type TimelineYear } from "@/lib/model-timeline";
import type { ProviderLineup } from "@/lib/lineup/read";
import { formatDay } from "@/lib/lineup/view";
import { PROVIDERS } from "@/lib/providers";
import type { Scores } from "@/lib/season-read";
import "./history.css";

const day = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }), month = new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" });

/** ", and today’s flagships": only of the labs whose flagship is in the list. An older check says its day, and "or later" when another lab was checked since. */
function flagshipWords(flagships: readonly { model: TimelineModel; readOn: string }[], labs: number, today: string): string {
  if (!flagships.length) return "";
  const checks = flagships.map((one) => one.readOn).sort(), [oldest] = checks, names = PROVIDERS.filter((provider) => flagships.some(({ model }) => model.provider === provider)).map((provider) => getProviderMeta(provider).label);
  return `, and ${oldest < today ? "the" : "today’s"} flagships${names.length < labs ? ` of ${new Intl.ListFormat("en-US").format(names)}` : ""}${oldest < today ? `, last checked ${formatDay(oldest)}${oldest < checks.at(-1)! ? " or later" : ""}` : ""}`;
}

/** Years, days and the models of each day, newest first. `lineups` is null when they could not be read: then no flagship is marked, and none is promised. */
export function ModelYears({ years, scores: { byId: scores, note }, lineups, today }: { years: TimelineYear[]; scores: Scores; lineups: ProviderLineup[] | null; today: string }) {
  const all = years.flatMap((year) => year.days.flatMap((day) => day.models));
  const flagships = (lineups ?? []).flatMap(({ entries, discoveredAt }) => entries.filter((entry) => entry.flagship && discoveredAt).flatMap((entry) => all.filter((model) => model.id === entry.model.id).map((model) => ({ model, readOn: discoveredAt!.slice(0, 10) }))));
  const ringed = new Set([...PROVIDERS.flatMap((provider) => landmarks(all.filter((model) => model.provider === provider)).map((model) => model.id)), ...flagships.map(({ model }) => model.id)]);
  return <>
    <p className="history-rings"><span className="history-ring" aria-hidden /><span>A ring marks the first of a new number{flagshipWords(flagships, new Set(all.map((model) => model.provider)).size, today)}.{scores.size > 0 && <> A number after a name is its performance, higher is better: the <a href="https://epoch.ai/eci" target="_blank" rel="noopener noreferrer">Epoch Capabilities Index</a> by Epoch AI (CC BY 4.0).</>}{note && <strong> {note}</strong>}</span></p>
    {years.filter((year) => year.days.length > 0).map((year) => (
    <section key={year.year} id={`y-${year.year}`} className="history-year" aria-labelledby={`y-${year.year}-name`}>
      <h2 id={`y-${year.year}-name`}>{year.year} <small>{year.count} {year.count === 1 ? "model" : "models"}</small></h2>
      <ol>
        {year.days.map(({ on, models }) => (
          <li key={on} id={`d-${on}`}>
            <time dateTime={on}>{on.length === 7 ? <>{month.format(new Date(`${on}-01T00:00:00Z`))} <small>day not published</small></> : day.format(new Date(`${on}T00:00:00Z`))}</time>
            <ul>
              {models.map((model) => (
                <li key={model.id} className={ringed.has(model.id) ? "is-ringed" : undefined} style={getProviderStyle(model.provider)} data-model-id={model.id}>
                  <Link href={`/models/${model.id}`} prefetch={false}><span className={ringed.has(model.id) ? "history-ring" : "provider-dot"} aria-hidden /><span className="sr-only">{getProviderMeta(model.provider).label}: </span>{model.name}</Link>
                  {scores.has(model.id) && <b className="history-score"><span className="sr-only">Performance </span>{scores.get(model.id)}</b>}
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
