"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowUpRight } from "lucide-react";
import { getProviderStyle } from "@/lib/provider-meta";
import type { ComparisonRow, ModelView } from "@/lib/lineup/view";
import { Input } from "@/components/ui/controls";
import { FieldText, fieldProps } from "./field-text";

/**
 * Specifications and prices side by side, each cell with its own field state.
 * `differing` is the subset of `rows` whose values differ, computed by the page.
 * `partial`: some of the models are not checked regularly, and the page names them.
 */
export function SpecComparison({ models, rows, differing, partial }: { models: ModelView[]; rows: ComparisonRow[]; differing: ComparisonRow[]; partial?: boolean }) {
  const [differences, setDifferences] = useState(false);
  const shownRows = differences ? differing : rows;
  return (
    <>
      <div className="comparison-toolbar"><p className="comparison-explainer">Standard API prices in USD per million tokens, as each provider states them. A value the latest check could not confirm is marked with the date it was last verified.{partial && " The models named above as not checked regularly have no such date."}</p><label><Input type="checkbox" checked={differences} onChange={(event) => setDifferences(event.target.checked)} />Show differences only</label></div>
      <div className="comparison-desktop">
        <table className="comparison-table"><caption className="sr-only">Model specifications{differences ? ", differences only" : ""}</caption><thead><tr><th scope="col">What matters</th>{models.map((model) => <th scope="col" key={model.id} style={getProviderStyle(model.provider)} data-model-id={model.id} data-flagship={model.flagship ? "true" : undefined}><Link href={`/models/${model.id}`} prefetch={false}>{model.name}<ArrowUpRight size={15} aria-hidden /></Link></th>)}</tr></thead><tbody>{shownRows.map((row) => <tr key={row.label}><th scope="row">{row.label}</th>{row.cells.map((cell, i) => <td key={models[i].id} {...fieldProps(cell)}><FieldText field={cell} /></td>)}</tr>)}<tr><th scope="row">Sources</th>{models.map((model) => <td key={model.id} className="comparison-sources" style={getProviderStyle(model.provider)}>{model.sources.map((source) => <a key={source.url} href={source.url}>{source.label}<ArrowUpRight size={13} aria-hidden /></a>)}</td>)}</tr></tbody></table>
      </div>
      <div className="comparison-mobile">{shownRows.map((row) => <section key={row.label}><h3>{row.label}</h3><dl>{models.map((model, i) => <div key={model.id} style={getProviderStyle(model.provider)}><dt className="provider-label"><span className="provider-dot" aria-hidden />{model.name}</dt><dd {...fieldProps(row.cells[i])}><FieldText field={row.cells[i]} /></dd></div>)}</dl></section>)}<section><h3>Sources</h3>{models.map((model) => <div className="comparison-mobile-source" key={model.id} style={getProviderStyle(model.provider)}><Link href={`/models/${model.id}`} prefetch={false}>{model.name} profile</Link>{model.sources.map((source) => <a href={source.url} key={source.url}>{source.label} ↗</a>)}</div>)}</section></div>
    </>
  );
}
