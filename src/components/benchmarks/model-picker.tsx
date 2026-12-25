"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Plus, Search, X } from "lucide-react";
import { getProviderStyle } from "@/lib/provider-meta";
import { PROVIDERS, type Provider } from "@/lib/providers";
import { MAX_COMPARED, compareHref } from "@/lib/benchmarks/selection";

export interface PickerOption {
  id: string;
  name: string;
  provider: Provider;
  lab: string;
  /** How many of the default benchmarks have an independent result for it. */
  coverage: number;
  /** The first model of its lab's current lineup. */
  pick: boolean;
  /** Its provider does not serve it, or never did. */
  ended: boolean;
}

/**
 * Choose up to four tracked models from any lab. Each change navigates to the
 * URL for that selection, so the comparison is rendered on the server and the
 * address can be shared as it is.
 */
export function ModelPicker({ options, selected, defaultCount }: { options: readonly PickerOption[]; selected: readonly string[]; defaultCount: number }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<boolean | null>(null);
  const add = useRef<HTMLButtonElement>(null);
  const chosen = selected.map((id) => options.find((o) => o.id === id)).filter((o): o is PickerOption => !!o);
  const full = chosen.length >= MAX_COMPARED;
  const shows = !full && (open ?? chosen.length < 2);
  const go = (ids: string[]) => startTransition(() => router.push(compareHref(ids), { scroll: false }));

  const groups = useMemo(() => {
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const matches = options.filter((o) => !selected.includes(o.id) && terms.every((t) => `${o.name} ${o.id} ${o.lab}`.toLowerCase().includes(t)));
    // Models still served, then those with results: they are the ones a comparison can say something about.
    matches.sort((a, b) => Number(b.pick) - Number(a.pick) || Number(a.ended) - Number(b.ended) || b.coverage - a.coverage);
    return PROVIDERS.map((provider) => ({ provider, lab: options.find((o) => o.provider === provider)?.lab ?? provider, models: matches.filter((o) => o.provider === provider) })).filter((g) => g.models.length);
  }, [options, query, selected]);
  const shown = groups.reduce((n, g) => n + g.models.length, 0);

  const remove = (id: string) => { go(selected.filter((other) => other !== id)); add.current?.focus(); };

  return (
    <section className="picker" aria-labelledby="picker-heading" aria-busy={pending}>
      <h2 id="picker-heading" className="sr-only">Models to compare</h2>
      <ul className="picker-chosen" aria-label="Selected models">
        {chosen.map((model) => (
          <li key={model.id} style={getProviderStyle(model.provider)}>
            <span className="provider-dot" aria-hidden /><strong><span className="sr-only">{model.lab} </span>{model.name}</strong>
            <button type="button" onClick={() => remove(model.id)} aria-label={`Remove ${model.name}`}><X size={16} aria-hidden /></button>
          </li>
        ))}
        <li className="picker-add"><button ref={add} type="button" aria-expanded={shows} aria-controls="picker-options" disabled={full} onClick={() => setOpen(!shows)}><Plus size={16} aria-hidden />{full ? "Four is the most" : "Add a model"}</button></li>
      </ul>
      <p className="sr-only" role="status" aria-live="polite">{pending ? "Updating the comparison…" : `${chosen.length} of ${MAX_COMPARED} selected${full ? ". Remove one to add another." : ""}`}</p>
      <div id="picker-options" className="picker-panel" hidden={!shows}>
        <div className="search-field">
          <Search className="size-4 shrink-0" aria-hidden />
          <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Name, ID or lab" aria-label="Filter models" className="min-w-0 w-full" />
        </div>
        <p className="sr-only" role="status" aria-live="polite">{shows ? `${shown} models match` : ""}</p>
        {shown === 0 ? <p className="picker-none">No tracked model matches “{query}”.</p> : (
          <div className="picker-options">
            {groups.map((group) => (
              <fieldset key={group.provider} style={getProviderStyle(group.provider)} disabled={pending}>
                <legend><span className="provider-dot" aria-hidden />{group.lab}</legend>
                <ul>
                  {group.models.map((model) => (
                    <li key={model.id}>
                      <button type="button" onClick={() => { setQuery(""); go([...selected, model.id]); if (selected.length + 1 >= MAX_COMPARED) setOpen(false); }}>
                        <strong>{model.name}</strong>
                        <small>{model.ended && "Not available · "}{model.coverage ? `${model.coverage} of ${defaultCount} benchmarks` : model.ended ? "No results" : "No results yet"}</small>
                      </button>
                    </li>
                  ))}
                </ul>
              </fieldset>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
