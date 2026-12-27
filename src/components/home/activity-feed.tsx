"use client";

import { Input, Select } from "@/components/ui/controls";
import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Search, X } from "lucide-react";
import { UpdateDays } from "@/components/updates/update-days";
import { filterActivity, type ActivityItem } from "@/lib/activity";
import { PROVIDERS, isProvider } from "@/lib/providers";
import { getProviderMeta, getProviderStyle } from "@/lib/provider-meta";

const CATEGORIES = {
  changes: "Product updates",
  all: "All activity",
  releases: "Releases",
  news: "News",
  docs: "Docs & models",
  status: "Status",
};
const PAGE = 14;

/** `today` is the server's day (YYYY-MM-DD, UTC), so both renders agree. */
export function ActivityFeed({ items, today }: { items: ActivityItem[]; today: string }) {
  const [provider, setProvider] = useState("all");
  const [category, setCategory] = useState("changes");
  const [query, setQuery] = useState("");
  const [prereleases, setPrereleases] = useState(false);
  const [visibleCount, setVisibleCount] = useState(PAGE);
  // A button that does its work and is gone would leave the keyboard at the top of the page.
  const feed = useRef<HTMLDivElement>(null), search = useRef<HTMLInputElement>(null);
  const filtered = useMemo(
    () => filterActivity(items, provider, category, query, prereleases),
    [items, provider, category, query, prereleases],
  );
  const reset = () => {
    setProvider("all");
    setCategory("changes");
    setQuery("");
    setPrereleases(false);
    setVisibleCount(PAGE);
    search.current?.focus();
  };
  const showMore = () => {
    flushSync(() => setVisibleCount(visibleCount + PAGE));
    if (filtered.length <= visibleCount + PAGE) feed.current?.querySelectorAll(".activity-item")[visibleCount]?.querySelector("a")?.focus();
  };
  return (
    <div ref={feed}>
      <div
        className="feed-provider-tabs"
        role="group"
        aria-label="Filter updates by provider"
      >
        {["all", ...PROVIDERS].map((p) => (
          <button
            key={p}
            type="button"
            aria-pressed={p === provider}
            style={isProvider(p) ? getProviderStyle(p) : undefined}
            onClick={() => setProvider(p)}
          >
            {isProvider(p) && <span className="provider-dot" aria-hidden />}
            {p === "all"
              ? "All providers"
              : getProviderMeta(p as (typeof PROVIDERS)[number]).label}
          </button>
        ))}
      </div>
      <div className="feed-tools">
        <div className="search-field">
          <Search size={17} aria-hidden />
          <Input
            ref={search}
            aria-label="Search recent updates"
            placeholder="Search recent updates…"
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          {query ? (
            <button
              type="button"
              aria-label="Clear update search"
              onClick={() => { setQuery(""); search.current?.focus(); }}
            >
              <X size={16} aria-hidden />
            </button>
          ) : null}
        </div>
        <Select
          aria-label="Update type"
          value={category}
          onChange={(event) => setCategory(event.target.value)}
        >
          {Object.entries(CATEGORIES).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </Select>
      </div>
      <div className="feed-result-bar">
        <p role="status" aria-live="polite">
          {filtered.length} recent{" "}
          {filtered.length === 1 ? "update" : "updates"}
        </p>
        <label>
          <Input
            type="checkbox"
            checked={prereleases}
            onChange={(event) => setPrereleases(event.target.checked)}
          />
          Include prereleases
        </label>
      </div>
      {filtered.length ? (
        <UpdateDays items={filtered.slice(0, visibleCount)} today={today} />
      ) : (
        <div className="filter-empty">
          <h3>No matching recent updates</h3>
          <p>
            Try another search or include prereleases. These filters search the
            loaded recent updates.
          </p>
          <button type="button" className="action-link" onClick={reset}>
            Reset filters
          </button>
        </div>
      )}
      {filtered.length > visibleCount ? (
        <button
          type="button"
          className="load-more"
          onClick={showMore}
        >
          Show more updates <span>{filtered.length - visibleCount} more</span>
        </button>
      ) : null}
      <p className="feed-footnote">
        The last seven days, and the newest of each provider before that. One
        release is one entry, with all its sources.
      </p>
      <nav className="feed-older" aria-label="All updates">
        <span>All updates:</span>
        {PROVIDERS.map((p) => (
          <Link key={p} href={`/${p}/changelog`} prefetch={false} style={getProviderStyle(p)}>
            <span className="provider-dot" aria-hidden />
            {getProviderMeta(p).label} changelog
          </Link>
        ))}
      </nav>
    </div>
  );
}
