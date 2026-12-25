import { ArrowUpRight } from "lucide-react";
import type { ActivityItem } from "@/lib/activity";
import { getProviderMeta, getProviderStyle } from "@/lib/provider-meta";

const WEEKDAY = new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone: "UTC" });
const DATE = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const OLD = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

/** Consecutive updates of one day, in the order they are in. */
function byDay(items: readonly ActivityItem[]): { day: string; items: ActivityItem[] }[] {
  const days: { day: string; items: ActivityItem[] }[] = [];
  for (const item of items) {
    const day = item.timestamp.slice(0, 10);
    if (days.at(-1)?.day === day) days.at(-1)!.items.push(item);
    else days.push({ day, items: [item] });
  }
  return days;
}

/** Updates along a stem, one group per day. `today` is the server's day (YYYY-MM-DD, UTC), so both renders agree. */
export function UpdateDays({ items, today, provider = true, level = 3 }: { items: readonly ActivityItem[]; today: string; provider?: boolean; level?: 2 | 3 }) {
  const Day = level === 2 ? "h2" : "h3", Title = level === 2 ? "h3" : "h4";
  return (
    <ol className="activity-days">
      {byDay(items).map(({ day, items: updates }) => (
        <li key={day} className="activity-day">
          <Day className="activity-date"><time dateTime={day}>{day === today ? "Today" : (day.slice(0, 4) === today.slice(0, 4) ? DATE : OLD).format(new Date(day))}<span>{WEEKDAY.format(new Date(day))}</span></time></Day>
          <ol>
            {updates.map((item) => {
              const href = item.sources.find((s) => s.url)?.url;
              return (
                <li key={item.id} className="activity-item" style={getProviderStyle(item.provider)}>
                  <Title className="activity-title">
                    {href ? <a href={href} target="_blank" rel="noopener noreferrer">{item.title}</a> : item.title}
                    {item.prerelease ? <span className="preview-label">Prerelease</span> : null}
                  </Title>
                  {item.summary ? <p className="activity-summary">{item.summary}</p> : null}
                  <p className="activity-sources">
                    {provider ? <span className="activity-provider">{getProviderMeta(item.provider).label}</span> : null}
                    {item.sources.map((source, i) =>
                      source.url ? (
                        <a key={`${source.label}-${i}`} href={source.url} target="_blank" rel="noopener noreferrer">
                          {source.label}
                          <ArrowUpRight size={12} aria-hidden />
                        </a>
                      ) : (
                        <span key={`${source.label}-${i}`}>{source.label}</span>
                      ),
                    )}
                    {!item.published ? <span title={`Detected ${item.timestamp}`}>date not stated</span> : null}
                  </p>
                </li>
              );
            })}
          </ol>
        </li>
      ))}
    </ol>
  );
}
