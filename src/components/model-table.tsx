"use client";

import { Input, Select } from "@/components/ui/controls";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Check, Copy, Search } from "lucide-react";
import "@/components/model/model-table.css";
import {
  capabilityLabel,
  capabilityOptions,
  formatContext,
  formatTrackedDate,
  selectModels,
  trueCapabilities,
  type ListedModel,
  type ModelAvailability,
  type ModelSort,
} from "@/lib/model-catalog";

function ModelIdentity({ model }: { model: ListedModel }) {
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">(
    "idle",
  );
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);
  async function copyId() {
    try {
      await navigator.clipboard.writeText(model.apiId ?? model.id);
      if (!mounted.current) return;
      setCopyState("copied");
    } catch {
      if (mounted.current) setCopyState("failed");
    }
    if (!mounted.current) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopyState("idle"), 4000);
  }
  return (
    <div className="min-w-0">
      <p className="font-medium text-[var(--color-text-primary)] [overflow-wrap:anywhere]">
        <Link href={`/models/${model.id}`} className="model-name-link">
          {model.displayName || model.id}
        </Link>
      </p>
      <div className="mt-1 flex items-center gap-2">
        {model.apiId ? (
          <code className="model-id min-w-0 flex-1 whitespace-normal break-all">
            {model.apiId}
          </code>
        ) : (
          <span className="min-w-0 flex-1 text-sm text-[var(--color-text-muted)]">
            No published API ID
          </span>
        )}
        <Link href={`/compare?models=${encodeURIComponent(model.id)}`} className="compare-model-link" aria-label={`Compare ${model.displayName || model.id} on benchmarks`}>
          Compare
        </Link>
        {model.apiId && (
          <button
            type="button"
            className="copy-model-id"
            aria-label={`Copy model ID ${model.apiId}`}
            onClick={copyId}
          >
            {copyState === "copied" ? (
              <Check size={15} aria-hidden />
            ) : (
              <Copy size={15} aria-hidden />
            )}
          </button>
        )}
      </div>
      <span
        role="status"
        className={
          copyState === "idle"
            ? "sr-only"
            : "text-xs text-[var(--color-text-muted)]"
        }
      >
        {copyState === "copied"
          ? "Model ID copied"
          : copyState === "failed"
            ? "Couldn’t copy. Select the model ID to copy it manually."
            : ""}
      </span>
    </div>
  );
}

function Capabilities({ model }: { model: ListedModel }) {
  const keys = trueCapabilities(model.capabilities);
  if (!keys.length) {
    return (
      <span className="text-sm text-[var(--color-text-muted)]">
        None reported
      </span>
    );
  }
  return (
    <div className="flex min-w-0 flex-wrap gap-1.5">
      {keys.map((key) => (
        <span
          key={key}
          className="capability-tag max-w-full whitespace-normal text-xs [overflow-wrap:anywhere]"
        >
          {capabilityLabel(key)}
        </span>
      ))}
    </div>
  );
}

/** The release date and, once announced, the end of the model. */
function ModelDates({ model }: { model: ListedModel }) {
  const tracked = formatTrackedDate(model.firstSeenAt);
  return (
    <>
      {model.releasedOn ? (
        <time dateTime={model.releasedOn}>{model.releasedOn}</time>
      ) : tracked ? (
        <span>
          First tracked <time dateTime={tracked}>{tracked}</time>
        </span>
      ) : (
        <span>Not reported</span>
      )}
      {model.status && <span className="model-status">{model.status}</span>}
    </>
  );
}

export function ModelTable({ models }: { models: readonly ListedModel[] }) {
  const id = useId();
  const [query, setQuery] = useState("");
  const [capability, setCapability] = useState<string | null>(null);
  const [availability, setAvailability] = useState<ModelAvailability>("all");
  const [sort, setSort] = useState<ModelSort>("newest");
  const options = useMemo(() => capabilityOptions(models), [models]);
  const activeCapability =
    capability !== null && options.includes(capability) ? capability : null;
  const visible = useMemo(
    () => selectModels(models, query, activeCapability, sort, availability),
    [models, query, activeCapability, sort, availability],
  );
  // An ID that only points at another model has a row, and is not one more model.
  const own = (list: readonly ListedModel[]) =>
    list.filter((model) => !model.aliasOf).length;
  const aliases = visible.length - own(visible);
  const changed =
    query !== "" ||
    activeCapability !== null ||
    availability !== "all" ||
    sort !== "newest";

  function reset() {
    setQuery("");
    setCapability(null);
    setAvailability("all");
    setSort("newest");
  }

  return (
    <section aria-label="Model catalog" className="min-w-0 space-y-4">
      <div className="model-toolbar flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1 basis-64">
          <label htmlFor={`${id}-search`} className="mb-1 block text-sm">
            Search models
          </label>
          <div className="search-field">
            <Search className="size-4 shrink-0" aria-hidden="true" />
            <Input
              id={`${id}-search`}
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="ID, name, or capability"
              className="min-w-0 w-full"
            />
          </div>
        </div>
        <div className="min-w-0 max-w-full">
          <label htmlFor={`${id}-capability`} className="mb-1 block text-sm">
            Capability
          </label>
          <Select
            id={`${id}-capability`}
            value={activeCapability === null ? "" : `cap:${activeCapability}`}
            onChange={(event) =>
              setCapability(
                event.target.value === "" ? null : event.target.value.slice(4),
              )
            }
          >
            <option value="">All capabilities</option>
            {options.map((key) => (
              <option key={key} value={`cap:${key}`}>
                {capabilityLabel(key)}
              </option>
            ))}
          </Select>
        </div>
        <div className="min-w-0 max-w-full">
          <label
            htmlFor={`${id}-availability`}
            className="mb-1 block text-sm"
          >
            Availability
          </label>
          <Select
            id={`${id}-availability`}
            value={availability}
            onChange={(event) =>
              setAvailability(event.target.value as ModelAvailability)
            }
          >
            <option value="all">Every model</option>
            <option value="available">Available now</option>
            <option value="ended">Not available</option>
          </Select>
        </div>
        <div className="min-w-0 max-w-full">
          <label htmlFor={`${id}-sort`} className="mb-1 block text-sm">
            Sort by
          </label>
          <Select
            id={`${id}-sort`}
            value={sort}
            onChange={(event) => setSort(event.target.value as ModelSort)}
          >
            <option value="newest">Newest release</option>
            <option value="name">Name A–Z</option>
            <option value="context">Largest context</option>
          </Select>
        </div>
        <button
          type="button"
          className="action-link"
          disabled={!changed}
          onClick={reset}
        >
          Reset
        </button>
      </div>

      <div className="model-results space-y-1 text-sm text-[var(--color-text-secondary)]">
        <p role="status" aria-live="polite" aria-atomic="true">
          Showing {own(visible)} of {own(models)} models
          {aliases > 0 && ` and ${aliases} ${aliases === 1 ? "alias" : "aliases"}`}
        </p>
      </div>

      {visible.length === 0 ? (
        <div className="filter-empty space-y-2">
          <p className="font-medium">
            {models.length === 0
              ? "No models tracked yet"
              : "No models match your filters"}
          </p>
          <p className="text-sm text-[var(--color-text-secondary)]">
            {models.length === 0
              ? "The catalog has no model records to display."
              : "Try a different search or reset the filters."}
          </p>
        </div>
      ) : (
        <>
          <ul
            className="model-mobile-list space-y-3 lg:hidden"
            aria-label="Models"
          >
            {visible.map((model) => (
              <li
                key={model.id}
                className="model-mobile-card min-w-0 space-y-3"
              >
                <ModelIdentity model={model} />
                <p className="text-sm">
                  Context: {formatContext(model.contextWindow)}
                </p>
                <Capabilities model={model} />
                <p className="text-sm text-[var(--color-text-muted)]">
                  {model.releasedOn && model.status !== "Announced" && "Released "}
                  <ModelDates model={model} />
                </p>
              </li>
            ))}
          </ul>
          <div className="hidden lg:block">
            <div className="model-table-wrap overflow-x-auto">
              <table className="model-table w-full text-left text-sm">
                <caption className="sr-only">Filtered model catalog</caption>
                <thead>
                  <tr>
                    <th scope="col" className="w-[32%] px-4 py-3">
                      Model
                    </th>
                    <th scope="col" className="w-[20%] px-4 py-3">
                      Context
                    </th>
                    <th scope="col" className="w-[30%] px-4 py-3">
                      Capabilities
                    </th>
                    <th scope="col" className="w-[18%] px-4 py-3">
                      Released
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((model) => (
                    <tr key={model.id}>
                      <td className="px-4 py-3 align-top">
                        <ModelIdentity model={model} />
                      </td>
                      <td className="px-4 py-3 align-top">
                        {formatContext(model.contextWindow)}
                      </td>
                      <td className="px-4 py-3 align-top">
                        <Capabilities model={model} />
                      </td>
                      <td className="px-4 py-3 align-top text-[var(--color-text-muted)]">
                        <ModelDates model={model} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
