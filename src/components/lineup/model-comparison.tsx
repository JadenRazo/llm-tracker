"use client";

import Link from "next/link";
import { Fragment, useState } from "react";
import { ArrowUpRight } from "lucide-react";
import { getProviderStyle } from "@/lib/provider-meta";
import { ratePair, type ComparisonGroup, type ComparisonRow, type ModelView } from "@/lib/lineup/view";
import { FieldText, fieldProps } from "./field-text";

const RATE_UNIT = "Standard, per 1M tokens";

/**
 * Specifications and prices side by side, each cell with its own field state.
 * `differing` is the subset of `rows` whose values differ, computed by the page.
 * Rows are shown under the group each one names, in the order the page gives them.
 */
export function SpecComparison({ models, rows, differing }: { models: ModelView[]; rows: ComparisonRow[]; differing: ComparisonRow[] }) {
  const [differences, setDifferences] = useState(false);
  const shownRows = differences ? differing : rows;
  const order = rows.reduce<ComparisonGroup[]>((seen, row) => (seen.includes(row.group) ? seen : [...seen, row.group]), []);
  // The official sources always close the last group, so that group is never empty.
  const groups = order.map((label, i) => ({ label, rows: shownRows.filter((row) => row.group === label), sources: i === order.length - 1 }))
    .filter((group) => group.rows.length > 0 || group.sources);
  // On a phone the two rate rows share one block, a model per line with input and output side by side,
  // but only while both are shown: with differences only, a rate that does not differ stays hidden.
  const rates = ratePair(shownRows);
  return (
    <>
      <div className="comparison-toolbar"><p className="comparison-explainer">Standard API prices in USD per million tokens, as each provider states them. A value the latest check could not confirm is marked with the date it was last verified.</p><label><input type="checkbox" checked={differences} onChange={(event) => setDifferences(event.target.checked)} />Show differences only</label></div>
      <div className="comparison-desktop">
        <table className="comparison-table comparison-grouped">
          <caption className="sr-only">Model specifications{differences ? ", differences only" : ""}</caption>
          <thead><tr><th scope="col">What matters</th>{models.map((model) => <th scope="col" key={model.id} style={getProviderStyle(model.provider)} data-model-id={model.id} data-flagship={model.flagship ? "true" : undefined}><Link href={`/models/${model.id}`}>{model.name}<ArrowUpRight size={15} aria-hidden /></Link></th>)}</tr></thead>
          {groups.map((group) => (
            <tbody key={group.label} data-group={group.label}>
              <tr className="comparison-group"><th scope="rowgroup" colSpan={models.length + 1}>{group.label}</th></tr>
              {group.rows.map((row) => <tr key={row.label} className={row.rate ? "comparison-rate" : undefined}><th scope="row">{row.label}{row.rate && <small>{RATE_UNIT}</small>}</th>{row.cells.map((cell, i) => <td key={models[i].id} {...fieldProps(cell)}><FieldText field={cell} /></td>)}</tr>)}
              {group.sources && <tr><th scope="row">Official sources</th>{models.map((model) => <td key={model.id} className="comparison-sources" style={getProviderStyle(model.provider)}>{model.sources.map((source) => <a key={source.url} href={source.url}>{source.label}<ArrowUpRight size={13} aria-hidden /></a>)}</td>)}</tr>}
            </tbody>
          ))}
        </table>
      </div>
      <div className="comparison-mobile">
        {groups.map((group) => (
          <Fragment key={group.label}>
            <p className="comparison-group-label">{group.label}</p>
            {group.rows.map((row) => {
              if (row.rate && rates) {
                // Both rates are drawn once, where the first of the two rows falls.
                if (row !== rates.input) return null;
                const { input, output } = rates;
                return (
                  <section key="rates" className="comparison-mobile-rates">
                    <h3>Standard price<small>per 1M tokens</small></h3>
                    <dl>
                      <div className="comparison-rates-head" aria-hidden><dt>Model</dt><dd><span>Input</span><span>Output</span></dd></div>
                      {models.map((model, i) => <div key={model.id} style={getProviderStyle(model.provider)}><dt className="provider-label"><span className="provider-dot" aria-hidden />{model.name}</dt><dd {...fieldProps(input.cells[i])}><span><span className="sr-only">Input </span>{input.cells[i].text}</span><span><span className="sr-only">Output </span>{output.cells[i].text}</span><FieldText field={input.cells[i]} text="" /></dd></div>)}
                    </dl>
                  </section>
                );
              }
              return <section key={row.label}><h3>{row.label}{row.rate && <small>{RATE_UNIT}</small>}</h3><dl>{models.map((model, i) => <div key={model.id} style={getProviderStyle(model.provider)}><dt className="provider-label"><span className="provider-dot" aria-hidden />{model.name}</dt><dd {...fieldProps(row.cells[i])}><FieldText field={row.cells[i]} /></dd></div>)}</dl></section>;
            })}
            {group.sources && <section><h3>Official sources</h3>{models.map((model) => <div className="comparison-mobile-source" key={model.id} style={getProviderStyle(model.provider)}><Link href={`/models/${model.id}`}>{model.name} profile</Link>{model.sources.map((source) => <a href={source.url} key={source.url}>{source.label} ↗</a>)}</div>)}</section>}
          </Fragment>
        ))}
      </div>
    </>
  );
}
