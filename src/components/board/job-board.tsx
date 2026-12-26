"use client";

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { Slider } from "@/components/ui/controls";
import { keep, readKept } from "@/lib/kept-state";
import type { BoardRow } from "@/lib/lineup/board";
import { getProviderStyle } from "@/lib/provider-meta";
import { PROVIDERS, type Provider } from "@/lib/providers";
import { JOBS, REREAD_ASSUMED, WORDS_PER_MILLION, assumesReread, fits, jobCost, jobTokens, money, rounded, stops, type Job, type JobSize, type SizeKey } from "@/lib/task-cost";
import "./job-board.css";

const useBrowserLayoutEffect = typeof window === "undefined" ? () => {} : useLayoutEffect;
const n = (value: number) => value.toLocaleString("en-US");

export type JobRow = Pick<BoardRow, "id" | "name" | "provider" | "rates" | "limits"> & { missing: string };
type Priced = { row: JobRow; cost: number | null; fit: boolean; assumed: boolean };

const price = (rows: readonly JobRow[], job: Job, size: JobSize): Priced[] => rows.map((row) => {
  const tokens = jobTokens(size, job.unit, row.provider);
  return { row, cost: row.rates && jobCost(row.rates, tokens), fit: fits(row.limits, tokens), assumed: !!row.rates && assumesReread(row.rates, tokens) };
});
const usable = (one: Priced): one is Priced & { cost: number } => one.cost !== null && one.fit;
const amount = (one: Priced, share = 1) => (one.cost === null ? one.row.missing : !one.fit ? "Too long for one request" : `${one.row.rates!.startingAt && !one.row.rates!.longContext ? "from " : ""}${money(one.cost * share)}`);

const basis = ({ unit }: Job, { reads, writes, thinks, view, steps, times }: JobSize) => (unit === "words"
  ? `${n(reads)} words read, ${n(writes)} written and ${n(thinks)} of thinking${times > 1 ? " for each" : ""}`
  : `${times > 1 ? `${times} tasks, each with ` : ""}${n(reads)} tokens of new text, ${n(view)} in view for ${steps} steps and ${n(writes)} written`);

/** At which price text that is read again was counted. Every lab states one; where it could not be read, the page says what stands in for it. */
function reread(shown: Priced[]): string {
  const without = shown.filter((one) => one.assumed);
  if (without.length && without.length === shown.length) return REREAD_ASSUMED;
  return `Text that is read again is counted at the lower price each lab states for it.${without.length ? ` For ${new Intl.ListFormat("en-US").format(new Set(without.map(({ row }) => row.name)))} no such price could be read, so a tenth of the price of new text is counted.` : ""}`;
}

/** What a job of everyday life costs with each current model: plain bars from zero, and the sizes they rest on. */
export function JobBoard({ rows, names }: { rows: JobRow[]; names: Record<Provider, string> }) {
  const [key, setKey] = useState(JOBS[0].key), [sizes, setSizes] = useState<Record<string, JobSize>>({}), [byLab, setByLab] = useState(false);
  const job = JOBS.find((one) => one.key === key)!, size = sizes[key] ?? job.size, [whole, other] = job.amounts;
  const list = useRef<HTMLOListElement>(null), before = useRef(new Map<string, number>());

  const priced = price(rows, job, size), costs = priced.filter(usable).map((one) => one.cost), most = Math.max(0, ...costs), least = Math.min(...costs);
  // The bars keep the scale of our example while the sizes are moved, or every bar would stay as long as it was. When an
  // amount outgrows it the scale follows, and the thin mark of the example shows by how much.
  const changed = sizes[key] !== undefined && job.sliders.some((one) => size[one.key] !== job.size[one.key]);
  const example = new Map((changed ? price(rows, job, job.size) : priced).filter(usable).map((one) => [one.row.id, one.cost])), full = Math.max(most, ...example.values());
  const [open, setOpen] = useState(false);
  useBrowserLayoutEffect(() => {
    const kept = readKept<{ key: string; sizes: Record<string, JobSize>; byLab: boolean; open: boolean }>("jobs");
    if (!kept || !JOBS.some((one) => one.key === kept.key)) return;
    setKey(kept.key); setSizes(kept.sizes); setByLab(kept.byLab); setOpen(kept.open);
  }, []);
  const touched = useRef(false);
  useEffect(() => { if (touched.current) keep("jobs", { key, sizes, byLab, open }); touched.current = true; }, [key, sizes, byLab, open]);
  // By lab, the rows keep the order of the lineups. Models without an amount always come last.
  const shown = byLab ? priced : [...priced].sort((a, b) => Number(usable(b)) - Number(usable(a)) || (a.cost ?? 0) - (b.cost ?? 0));

  // Rows that change places slide there. Their old places are read just before the change.
  function change(apply: () => void) {
    before.current = new Map([...(list.current?.querySelectorAll<HTMLElement>("[data-job-row]") ?? [])].map((el) => [el.dataset.jobRow!, el.getBoundingClientRect().top]));
    apply();
  }
  useBrowserLayoutEffect(() => {
    if (!before.current.size || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    for (const el of list.current?.querySelectorAll<HTMLElement>("[data-job-row]") ?? []) {
      const was = before.current.get(el.dataset.jobRow!), moved = was === undefined ? 0 : was - el.getBoundingClientRect().top;
      if (Math.abs(moved) > 1) el.animate([{ transform: `translateY(${moved}px)` }, { transform: "none" }], { duration: 380, easing: "cubic-bezier(.22, 1, .36, 1)" });
    }
    before.current.clear();
  });

  return (
    <div className="jobs">
      <div className="job-tabs" role="group" aria-label="Choose a job">
        {JOBS.map((one) => <button key={one.key} type="button" aria-pressed={one.key === key} onClick={() => one.key !== key && change(() => setKey(one.key))}>{one.tab}</button>)}
      </div>
      <p className="job-answer" role="status">{costs.length ? <>{job.doing(size)} costs <b>{money(least)}</b>{most > least && <> to <b>{money(most)}</b></>}{most > least && ", depending on the model"}.</> : "No price could be read just now."}</p>
      {/* Beside the sizes this would say everything twice; on a narrow screen, where they are folded away, it is needed. */}
      <p className="job-basis">Assumes {basis(job, size)}. <button type="button" aria-expanded={open} aria-controls="job-sizes" onClick={() => setOpen(!open)}>{open ? "Close" : "Change this"}</button></p>
      <div className="job-body">
        <Sizes key={key} job={job} size={size} open={open} changed={changed} result={costs.length ? `${money(least)}${most > least ? ` to ${money(most)}` : ""}` : null} set={(next) => change(() => setSizes({ ...sizes, [key]: next }))} />
        <div className="job-chart">
          <div className="job-head">
            <div className="job-order" role="group" aria-label="Order">
              {[["Cheapest first", false], ["By lab", true]].map(([label, value]) => <button key={String(label)} type="button" aria-pressed={byLab === value} onClick={() => byLab !== value && change(() => setByLab(!!value))}>{label}</button>)}
            </div>
            <span className="job-unit" aria-hidden>{whole}</span><span aria-hidden>{other.name}</span>
          </div>
          <ol ref={list} aria-label={`${job.doing(size)}, cost per model`}>
            {shown.map((one) => (
              <li key={one.row.id} data-job-row={one.row.id} className={usable(one) ? undefined : "is-none"} style={{ ...getProviderStyle(one.row.provider), "--share": usable(one) && full > 0 ? Math.max(0.003, one.cost / full) : 0, "--was": full > 0 ? (example.get(one.row.id) ?? 0) / full : 0 } as CSSProperties}>
                <Link href={`/models/${one.row.id}`} prefetch={false}><span className="provider-dot" aria-hidden /><span className="sr-only">{names[one.row.provider]}: </span>{one.row.name}</Link>
                <span className="job-track"><i aria-hidden><i /></i>{changed && usable(one) && <s aria-hidden><i /></s>}<b><span className="sr-only">{whole}: </span>{amount(one)}</b></span>
                <span className="job-other">{usable(one) && <><span className="sr-only">{other.name}: </span>{amount(one, other.share)}</>}</span>
              </li>
            ))}
          </ol>
          <p className="job-note">Estimated from the list prices below. Thinking is billed as writing, and a request longer than a lab’s limit at its higher price.{size.view > 0 && ` ${reread(priced.filter(usable))}`} Batch discounts, keeping text ready to be read again, searches, other tools and taxes are not counted.</p>
        </div>
      </div>
      <JobTable rows={rows} />
    </div>
  );
}

/** The assumptions behind the amounts. They are examples, so each one says so and can be moved. */
function Sizes({ job, size, open, changed, result, set }: { job: Job; size: JobSize; open: boolean; changed: boolean; result: string | null; set: (size: JobSize) => void }) {
  const unit = (key: SizeKey) => (key === "steps" || key === "times" ? "" : ` ${job.unit}`);
  // Tokens are said in words and words in tokens, so that both kinds of reader know the size.
  const inTokens = (provider: Provider) => { const { fresh, written } = jobTokens(size, "words", provider); return `${n(rounded(fresh))} read and ${n(rounded(written))} written`; };
  const inWords = (tokens: number) => n(rounded((tokens * WORDS_PER_MILLION.claude.words) / 1_000_000));
  return (
    <section className={`job-sizes${open ? " is-open" : ""}`} id="job-sizes" aria-label="What we assume">
      <div className="job-sizes-head"><h3>What we assume</h3><button type="button" hidden={!changed} onClick={(event) => { event.currentTarget.closest("section")?.querySelector("input")?.focus({ preventScroll: true }); set(job.size); }}>Reset</button></div>
      <p>An example, not a measurement. <span className="job-move">{changed ? "The thin marks show what our example costs." : "Move a line to match your own work."}</span></p>
      {/* On a narrow screen the answer above and the bars below are out of sight while a line is moved. */}
      {result && <p className="job-result" aria-hidden><span>{job.amounts[0]}</span> <b>{result}</b></p>}
      {job.sliders.map(({ key, label, about }) => {
        const list = stops(job.size[key]), value = `${n(size[key])}${unit(key)}`;
        return (
          <div key={key} className="job-size">
            <span aria-hidden>{label}</span><b aria-hidden>{value}</b>
            <Slider aria-label={label} aria-describedby={`job-about-${key}`} share={list.indexOf(size[key]) / (list.length - 1)} min={0} max={list.length - 1} step={1} value={list.indexOf(size[key])} aria-valuetext={value} onChange={(event) => set({ ...size, [key]: list[Number(event.target.value)] })} />
            <small id={`job-about-${key}`}>{about}</small>
          </div>
        );
      })}
      <p className="job-tokens">{job.unit === "words"
        ? <>In tokens, the pieces a lab bills: about {inTokens("openai")} at OpenAI, {inTokens("gemini")} at Google, {inTokens("claude")} at Anthropic, which cuts the same words into more pieces.</>
        : <>In words: about {inWords(size.reads)} new, {inWords(size.view)} in view and {inWords(size.writes)} written{size.times > 1 ? ", for each task" : ""}.</>}
        {job.source && <> {job.source.text} <a href={job.source.url} target="_blank" rel="noopener noreferrer">{job.source.label}<ArrowUpRight size={13} aria-hidden /></a></>}</p>
    </section>
  );
}

/** Every job with every model, at the sizes we assume. Without JavaScript it is the way to the other jobs. */
function JobTable({ rows }: { rows: JobRow[] }) {
  const again = JOBS.filter((job) => job.size.view > 0).flatMap((job) => price(rows, job, job.size).filter(usable));
  return (
    <details className="job-table">
      <summary>All jobs in one table <span>{JOBS.length} jobs, {rows.length} models, at our example sizes</span></summary>
      <div>
        <table>
          <caption className="sr-only">Cost of each job with each model</caption>
          <thead><tr><th scope="col">Model</th>{JOBS.map((job) => <th key={job.key} scope="col"><span>{job.tab}</span> <small>{job.amounts[0]}</small></th>)}</tr></thead>
          <tbody>
            {PROVIDERS.flatMap((provider) => rows.filter((row) => row.provider === provider)).map((row) => (
              <tr key={row.id}><th scope="row">{row.name}</th>{JOBS.map((job) => <td key={job.key}>{amount(price([row], job, job.size)[0])}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>
      {again.length > 0 && <p className="job-note">{reread(again)}</p>}
    </details>
  );
}
