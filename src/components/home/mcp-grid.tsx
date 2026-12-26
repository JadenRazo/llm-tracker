import type { McpServer } from "@/lib/db/schema";
import { cleanPreview } from "@/components/event-card";
import { CopyText } from "@/components/ui/copy-text";
import { webLink } from "@/lib/web-link";

const stars = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : String(n));

/** The best-ranked MCP servers: what each does, and the command that installs it. */
export function McpGrid({ servers }: { servers: McpServer[] }) {
  return (
    <ul className="mcp-list">
      {servers.map((s) => (
        <li key={s.id}>
          <div>
            <h3>{webLink(s.repoUrl) ? <a href={s.repoUrl} target="_blank" rel="noreferrer noopener">{s.name}</a> : s.name}</h3>
            <p className="mcp-meta">{[s.official ? "Official" : "Community", s.stars === null ? null : `${stars(s.stars)} stars`, s.category].filter(Boolean).join(", ")}</p>
          </div>
          <div>
            {s.description ? <p>{cleanPreview(s.description)}</p> : null}
            {s.installCmd ? <CopyText text={s.installCmd} label={`the install command of ${s.name}`} /> : null}
          </div>
        </li>
      ))}
    </ul>
  );
}
