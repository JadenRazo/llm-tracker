import { cleanPreview } from "@/components/event-card";

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1).replaceAll("_", " ");
const date = (year: boolean) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", ...(year ? { year: "numeric" } : {}), timeZone: "UTC" });
const DAY = date(false), DAY_AND_YEAR = date(true);

/** "51 minutes", "3 hours", "4 days"; empty when it is less than a minute or unknown. */
function lasted(ms: number): string {
  const minutes = Math.round(ms / 60_000), [count, unit] = minutes < 90 ? [minutes, "minute"] : minutes < 48 * 60 ? [Math.round(minutes / 60), "hour"] : [Math.round(minutes / 1440), "day"];
  return count > 0 ? `${count} ${unit}${count === 1 ? "" : "s"}` : "";
}

/** The states in which nothing more happens. A report on the causes follows an incident that is already solved. */
const ENDED: Record<string, string> = { resolved: "Resolved", postmortem: "Resolved", completed: "Completed" };
/** What a lab writes under every solved incident. The state says it already; the rest of the note is worth reading. */
const SAID = /\b(?:resolved|mitigated|operating normally|returned to normal|sorry for|apologi[sz]e|apologies|your patience)\b/i;

/**
 * What an incident's stored notes say now: its state, its impact and the newest update, or how it ended. The pollers
 * write "_Impact: minor · Status: monitoring_" and one "- **state** (time): text" per update, oldest first.
 * Notes in another form are shown as they are.
 */
export function incidentSummary(bodyMd: string | null): string {
  const [, impact, status] = bodyMd?.match(/^_Impact: (.+?) · Status: (.+)_$/m) ?? [];
  if (!bodyMd || !status) return cleanPreview(bodyMd);
  const hit = impact && impact !== "none" ? impact : "";
  const [, ...parts] = bodyMd.split(/^- \*\*([^*]+)\*\* \(([^)]*)\): /m);
  const updates = Array.from({ length: parts.length / 3 }, (_, i) => ({ state: parts[3 * i]!, at: new Date(parts[3 * i + 1]!), text: parts[3 * i + 2]! }));
  const latest = updates.at(-1)?.text ?? "";
  if (status !== "over" && !ENDED[status]) return `${capital(status)}${hit && `, ${hit} impact`}. ${cleanPreview(latest)}`.trim();

  const effect = hit && hit !== "maintenance" ? ` ${capital(hit)} impact.` : "";
  if (status === "over") return `Over. When it ended was not recorded.${effect}`;
  // One that was opened again is solved twice, and ended the second time. Planned work begins when it is under way.
  const end = updates[updates.findLastIndex(({ state }) => !ENDED[state]) + 1]?.at, start = updates.find(({ state }) => state !== "scheduled")?.at;
  if (!end || !start || Number.isNaN(+end) || Number.isNaN(+start)) return `${ENDED[status]}.${effect}`;
  const time = lasted(+end - +start), rest = cleanPreview(latest.split(/(?<=[.!?])\s+/).filter((sentence) => !SAID.test(sentence)).join(" "));
  return `${ENDED[status]} ${(end.getUTCFullYear() === start.getUTCFullYear() ? DAY : DAY_AND_YEAR).format(end)}${time && ` after ${time}`}.${effect}${rest && ` ${rest}`}`;
}
