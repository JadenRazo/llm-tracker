"use client";

import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Slider } from "@/components/ui/controls";
import Link from "next/link";
import { getProviderStyle } from "@/lib/provider-meta";
import type { BoardField, BoardLab, BoardRow } from "@/lib/lineup/board";
import { priceScale } from "@/lib/price-scale";
import { RECEIVED, SENT, TASKS, TIMES, fits, money, pages, taskCost, type Task } from "@/lib/task-cost";
import { DataUnavailable } from "@/components/ui/data-unavailable";
import "./price-board.css";

const useBrowserLayoutEffect = typeof window === "undefined" ? () => {} : useLayoutEffect;
const percent = (share: number) => `${(share * 100).toFixed(2)}%`;
const n = (value: number) => value.toLocaleString("en-US");
const usd = (price: number) => (price < 1 ? `$${price.toFixed(2)}` : `$${price}`);

type Labels = Record<string, string>;
type Shown = { row: BoardRow; cost: number | null; fit: boolean };

/** Every model of the lineups on one price scale, or in the order of what a task of your own would cost. */
export function PriceBoard({ labs, names, day }: { labs: BoardLab[]; names: Labels; day: Labels }) {
  const [task, setTask] = useState<Task | null>(null);
  const list = useRef<HTMLOListElement>(null), before = useRef(new Map<string, number>());
  const rows = useMemo(() => labs.flatMap((lab) => lab.rows), [labs]), scale = useMemo(() => priceScale(rows), [rows]);

  const shown: Shown[] = rows.map((row) => ({ row, cost: task && row.rates ? taskCost(row.rates, task) : null, fit: !task || fits(row.limits, task) }));
  const usable = (one: Shown) => one.cost !== null && one.fit;
  const most = Math.max(...shown.filter(usable).map((one) => one.cost!), 0);
  const sorted = task ? [...shown].sort((a, b) => Number(usable(b)) - Number(usable(a)) || (a.cost ?? Infinity) - (b.cost ?? Infinity)) : shown;

  // Rows that change places slide there. Their old places are read just before the change.
  function change(next: Task | null) {
    before.current = new Map([...(list.current?.querySelectorAll<HTMLElement>("[data-model-id]") ?? [])].map((el) => [el.dataset.modelId!, el.getBoundingClientRect().top]));
    setTask(next);
  }
  useBrowserLayoutEffect(() => {
    if (!before.current.size || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    for (const el of list.current?.querySelectorAll<HTMLElement>("[data-model-id]") ?? []) {
      const was = before.current.get(el.dataset.modelId!), moved = was === undefined ? 0 : was - el.getBoundingClientRect().top;
      if (Math.abs(moved) > 1) el.animate([{ transform: `translateY(${moved}px)` }, { transform: "none" }], { duration: 380, easing: "cubic-bezier(.22, 1, .36, 1)" });
    }
    before.current.clear();
  }, [task]);

  const board = (one: Shown) => <Row key={one.row.id} {...one} task={task} scale={scale} most={most} />;
  return (
    <div className="board" data-mode={task ? "task" : "price"}>
      <div className="board-modes" role="group" aria-label="What to compare">
        <button type="button" aria-pressed={!task} onClick={() => task && change(null)}>List price</button>
        <button type="button" aria-pressed={!!task} onClick={() => task || change(TASKS[2].task)}>Cost of my task</button>
      </div>
      {task && <TaskControls task={task} change={change} />}
      <div className="board-axis" aria-hidden="true">
        {task ? <span className="board-axis-note">Estimated cost for a month, cheapest first</span> : <>
          <span className="board-key"><i className="is-in" />You send <i className="is-out" />It writes</span>
          <span className="board-ticks">{scale.ticks.map((tick) => <span key={tick.price} style={{ left: percent(tick.at) }}>{usd(tick.price)}</span>)}</span>
          <span className="board-unit">Per 1M tokens</span><span>Context</span></>}
      </div>
      <ol ref={list} className="board-rows">
        {task ? sorted.map(board) : labs.flatMap((lab) => [
          <li key={lab.provider} className="board-lab" style={getProviderStyle(lab.provider)} data-lineup-provider={lab.provider} data-lineup-checked-at={lab.checkedAt ?? undefined}>
            {lab.rows.length ? <><h3><span className="provider-dot" aria-hidden />{names[lab.provider]}</h3>{day[lab.provider] && <span>{lab.failed ? `Lineup as of ${day[lab.provider]}` : `Checked ${day[lab.provider]}`}</span>}</>
              : <DataUnavailable what={`The ${names[lab.provider]} lineup`} />}
          </li>,
          ...shown.filter((one) => one.row.provider === lab.provider).map(board),
        ])}
      </ol>
      {task && <p className="board-note">An estimate from the standard list prices above, with long-context rates where they apply. Models that think before they answer bill that as output too, so real bills can be higher. Caching, batch discounts and tools are not counted.</p>}
    </div>
  );
}

/** "From $0.10" with a quieter "from". */
const Price = ({ text }: { text: string }) => (text.startsWith("From ") ? <><small>from </small>{text.slice(5)}</> : <>{text}</>);
const field = (one: BoardField) => ({ "data-field-state": one.state, title: one.title });

function Row({ row, cost, fit, task, scale, most }: Shown & { task: Task | null; scale: ReturnType<typeof priceScale>; most: number }) {
  const { rates } = row, usable = cost !== null && fit;
  const place = !rates ? null : task ? { "--from": "0%", "--to": percent(usable && most > 0 ? cost / most : 0) } : { "--from": percent(scale.at(rates.input)), "--to": percent(scale.at(rates.output)) };
  return (
    <li className={`board-row${row.flagship ? " is-flagship" : ""}`} style={getProviderStyle(row.provider)} data-model-id={row.id} data-flagship={row.flagship ? "true" : "false"}>
      <div className="board-name">
        <Link href={`/models/${row.id}`}>{task && <span className="provider-dot" aria-hidden />}{row.name}</Link>
        {row.tagline && <p title={row.tagline}>{row.tagline}</p>}
      </div>
      <div className="board-track" aria-hidden="true">
        {!task && scale.ticks.map((tick) => <span key={tick.price} className="board-line" style={{ left: percent(tick.at) }} />)}
        {place && (!task || usable) && <span className="board-mark" style={place as CSSProperties}><i className="board-bar" /><i className="board-dot is-in" /><i className="board-dot is-out" /></span>}
      </div>
      {task ? (
        <p className="board-cost">{!rates ? <span>{row.price.text}</span> : !fit ? <span>Too long for one request</span> : <><b>{rates.startingAt && !rates.longContext ? "from " : ""}{money(cost!)}</b><span> a month</span></>}</p>
      ) : (
        <p className="board-price" {...field(row.price)}>
          {row.price.parts ? <><span className="board-in"><span className="sr-only">Input </span><Price text={row.price.parts[0]} /></span><span className="board-out"><span className="sr-only">Output </span><Price text={row.price.parts[1]} /></span></> : <span className="board-pending">{row.price.text}</span>}
          {row.price.caveat && <span className="field-caveat">{row.price.caveat}</span>}
        </p>
      )}
      <p className="board-context" {...field(row.context)}><span className="board-label">Context </span>{row.context.text}{row.context.caveat ? <span className="field-caveat">{row.context.caveat}</span> : row.condition && <small>{row.condition}</small>}</p>
    </li>
  );
}

function TaskControls({ task, change }: { task: Task; change: (task: Task) => void }) {
  const sliders: { key: keyof Task; label: string; stops: number[]; value: string; hint: string }[] = [
    { key: "sent", label: "You send", stops: SENT, value: `${n(task.sent)} tokens`, hint: pages(task.sent) },
    { key: "received", label: "It writes", stops: RECEIVED, value: `${n(task.received)} tokens`, hint: pages(task.received) },
    { key: "times", label: "How often", stops: TIMES, value: `${n(task.times)} ${task.times === 1 ? "time" : "times"}`, hint: "a month" },
  ];
  return (
    <div className="board-task">
      <div className="board-presets" role="group" aria-label="Example tasks">
        {TASKS.map((one) => <button key={one.label} type="button" aria-pressed={one.task.sent === task.sent && one.task.received === task.received && one.task.times === task.times} onClick={() => change(one.task)}>{one.label}</button>)}
      </div>
      <div className="board-sliders">
        {sliders.map(({ key, label, stops, value, hint }) => (
          <label key={key}><span>{label}</span><output>{value}<small>{hint}</small></output>
            <Slider share={stops.indexOf(task[key]) / (stops.length - 1)} min={0} max={stops.length - 1} step={1} value={Math.max(0, stops.indexOf(task[key]))} aria-valuetext={`${value}, ${hint}`} onChange={(event) => change({ ...task, [key]: stops[Number(event.target.value)] })} />
          </label>
        ))}
      </div>
    </div>
  );
}
