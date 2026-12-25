import { cleanPreview } from "@/components/event-card";

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1).replaceAll("_", " ");

/**
 * What an incident's stored notes say now: its state, its impact and the newest update. The pollers write
 * "_Impact: minor · Status: monitoring_" and one "- **state** (time): text" per update, oldest first.
 * Notes in another form are shown as they are.
 */
export function incidentSummary(bodyMd: string | null): string {
  const [, impact, status] = bodyMd?.match(/^_Impact: (.+?) · Status: (.+?)_/) ?? [];
  if (!bodyMd || !status) return cleanPreview(bodyMd);
  const updates = bodyMd.split(/^- \*\*[^*]+\*\* \([^)]*\): /m).slice(1);
  const latest = cleanPreview(updates.at(-1) ?? "");
  return `${capital(status)}${impact && impact !== "none" ? `, ${impact} impact` : ""}.${latest ? ` ${latest}` : ""}`;
}
