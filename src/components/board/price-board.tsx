import Link from "next/link";
import { DataUnavailable } from "@/components/ui/data-unavailable";
import type { BoardField, BoardLab, BoardRow } from "@/lib/lineup/board";
import { getProviderStyle } from "@/lib/provider-meta";
import { PROVIDERS } from "@/lib/providers";
import { WORDS_PER_MILLION } from "@/lib/task-cost";
import "./price-board.css";

type Labels = Record<string, string>;

/** "From $0.10" with a quieter "from". */
const Price = ({ text }: { text: string }) => (text.startsWith("From ") ? <><small>from </small>{text.slice(5)}</> : <>{text}</>);
const field = (one: BoardField) => ({ "data-field-state": one.state, title: one.title });

/** The published prices, word for word as numbers: a table with the models of each lab in its own order. */
export function PriceBoard({ labs, names, day }: { labs: BoardLab[]; names: Labels; day: Labels }) {
  return (
    <div className="board">
      <table>
        <caption>Dollars for <b>1 million tokens</b>, the pieces of words a lab counts. <WordCount names={names} />{labs.some((lab) => lab.rows.some((row) => row.longPrice)) && " Where a longer request costs more, the line under the name says from what length and how much."}</caption>
        <thead><tr><th scope="col">Model</th><th scope="col">What you send</th><th scope="col">What it writes back</th><th scope="col">Longest text <small>it takes at once, in tokens</small></th></tr></thead>
        {labs.map((lab) => (
          <tbody key={lab.provider} style={getProviderStyle(lab.provider)} data-lineup-provider={lab.provider} data-lineup-checked-at={lab.checkedAt ?? undefined}>
            <tr className="board-lab"><th scope="rowgroup" colSpan={4}>
              {lab.rows.length ? <><span className="provider-dot" aria-hidden />{names[lab.provider]}{day[lab.provider] && <small>{lab.failed ? `Lineup as of ${day[lab.provider]}` : `Checked ${day[lab.provider]}`}</small>}</>
                : <DataUnavailable what={`The ${names[lab.provider]} lineup`} />}
            </th></tr>
            {lab.rows.map((row) => <Row key={row.id} row={row} />)}
          </tbody>
        ))}
      </table>
    </div>
  );
}

function Row({ row }: { row: BoardRow }) {
  return (
    <tr className={`board-row${row.flagship ? " is-flagship" : ""}`} data-model-id={row.id} data-flagship={row.flagship ? "true" : "false"}>
      <th scope="row">
        <Link href={`/models/${row.id}`} prefetch={false}>{row.name}</Link>
        {row.tagline && <p className="board-tagline" title={row.tagline}>{row.tagline}</p>}
        {row.context.state !== "pending" && <p className="board-size" aria-hidden>{row.context.text} tokens at once</p>}
        {row.longPrice && <p className="board-long">{row.longPrice}</p>}
      </th>
      {row.price.parts ? row.price.parts.map((part, i) => <td key={i} className="board-price" {...field(row.price)}><Price text={part} />{i === 1 && row.price.caveat && <span className="field-caveat">{row.price.caveat}</span>}</td>)
        : <td className="board-price board-pending" colSpan={2} {...field(row.price)}>{row.price.text}</td>}
      <td className="board-context" {...field(row.context)}>{row.context.text}{row.context.caveat && <span className="field-caveat">{row.context.caveat}</span>}</td>
    </tr>
  );
}

/** How much text a million tokens is. The labs state different numbers, and each one is linked. */
export function WordCount({ names }: { names: Labels }) {
  return <>That is about {[...PROVIDERS].sort((a, b) => WORDS_PER_MILLION[b].words - WORDS_PER_MILLION[a].words).map((provider, i, all) => (
    <span key={provider}>{i > 0 && (i === all.length - 1 ? " and " : ", ")}<a href={WORDS_PER_MILLION[provider].url} target="_blank" rel="noopener noreferrer">{WORDS_PER_MILLION[provider].words.toLocaleString("en-US")}{i === 0 && " English words"}</a> at {names[provider]}</span>
  ))}.</>;
}
