"use client";

import { useMemo, useOptimistic, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Plus, Search, X } from "lucide-react";
import { Input } from "@/components/ui/controls";
import { getProviderStyle } from "@/lib/provider-meta";
import { PROVIDERS } from "@/lib/providers";
import { MAX_COMPARED, compareHref, matchingOptions, optionNote, type PickerOption } from "@/lib/benchmarks/selection";

/**
 * Choose up to four tracked models from any lab. Each change navigates to the
 * URL for that selection, so the comparison is rendered on the server and the
 * address can be shared as it is.
 */
export function ModelPicker({ options, selected, defaultCount }: { options: readonly PickerOption[]; selected: readonly string[]; defaultCount: number | null }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<boolean | null>(null);
  const add = useRef<HTMLButtonElement>(null);
  // What was asked for, before its page is here. Each press starts from this: one made during the wait would else undo the one before it.
  const [wanted, setWanted] = useOptimistic(selected);
  const chosen = wanted.map((id) => options.find((o) => o.id === id)).filter((o): o is PickerOption => !!o);
  const full = chosen.length >= MAX_COMPARED;
  const shows = !full && (open ?? chosen.length < 2);
  const go = (ids: string[]) => startTransition(() => { setWanted(ids); router.push(compareHref(ids), { scroll: false }); });

  const groups = useMemo(() => {
    const matches = matchingOptions(options, query, wanted);
    return PROVIDERS.map((provider) => ({ provider, lab: options.find((o) => o.provider === provider)?.lab ?? provider, models: matches.filter((o) => o.provider === provider) })).filter((g) => g.models.length);
  }, [options, query, wanted]);
  const shown = groups.reduce((n, g) => n + g.models.length, 0);

  // The button that was pressed is gone afterwards. The next step is this one; it can take the focus also while four are chosen.
  const remove = (id: string) => { go(wanted.filter((other) => other !== id)); add.current?.focus(); };
  const choose = (id: string, byPointer: boolean) => {
    setQuery("");
    go([...wanted, id]);
    if (wanted.length + 1 >= MAX_COMPARED) setOpen(false);
    add.current?.focus({ preventScroll: byPointer });
  };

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
        <li className="picker-add"><button ref={add} type="button" aria-expanded={shows} aria-controls="picker-options" aria-disabled={full} onClick={() => { if (!full) setOpen(!shows); }}><Plus size={16} aria-hidden />{full ? "Four is the most" : "Add a model"}</button></li>
      </ul>
      <p className="sr-only" role="status" aria-live="polite">{pending ? "Updating the comparison…" : `${chosen.length} of ${MAX_COMPARED} selected${full ? ". Remove one to add another." : ""}`}</p>
      <div id="picker-options" className="picker-panel" hidden={!shows}>
        <div className="search-field">
          <Search className="size-4 shrink-0" aria-hidden />
          <Input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Name, ID or lab" aria-label="Filter models" className="min-w-0 w-full" />
        </div>
        <p className="sr-only" role="status" aria-live="polite">{shows ? `${shown} models match` : ""}</p>
        {shown === 0 ? <p className="picker-none">No tracked model matches “{query}”.</p> : (
          <div className="picker-options">
            {groups.map((group) => (
              <fieldset key={group.provider} style={getProviderStyle(group.provider)}>
                <legend><span className="provider-dot" aria-hidden />{group.lab}</legend>
                <ul>
                  {group.models.map((model) => (
                    <li key={model.id}>
                      <button type="button" onClick={(event) => choose(model.id, event.detail > 0)}>
                        <strong>{model.name}</strong>
                        <small>{optionNote(model, defaultCount)}</small>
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
