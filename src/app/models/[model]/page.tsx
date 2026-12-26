import type { Metadata } from "next";
import { cache } from "react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowRight, ArrowUpRight } from "lucide-react";
import { getLineup, getProfile } from "@/lib/lineup/read";
import { formatDay, lineupModels, lineupView, profileView, usd, type ProfileView } from "@/lib/lineup/view";
import { boardRow, shortTokens, type BoardRow } from "@/lib/lineup/board";
import { compareHref } from "@/lib/benchmarks/selection";
import { getProviderMeta, getProviderStyle } from "@/lib/provider-meta";
import { FieldText, fieldProps } from "@/components/lineup/field-text";
import { LineupSourceNote } from "@/components/lineup/source-note";
import { ModelBenchmarks } from "@/components/benchmarks/model-benchmarks";
import { PriceLanes } from "@/components/benchmarks/price-lanes";
import "@/components/model/model-page.css";
import { LABS, readCatalogModel, type CatalogModel } from "@/lib/model-directory";
import { capabilityLabel, formatContext, formatTrackedDate, trueCapabilities } from "@/lib/model-catalog";
import { formatRelease, historyFor, lifecycle, lifecycleLabel, pageIdFor, pagePrice, publishedId, recordedPrice, recordedSources, withRecordedEnd, type ModelHistory, releaseWord } from "@/lib/model-history";
import type { Provider } from "@/lib/providers";
import { JOBS, fits, jobCost, jobTokens, money } from "@/lib/task-cost";

export const dynamic = "force-dynamic";
type Props = { params: Promise<{ model: string }> };
const today = () => new Date().toISOString().slice(0, 10);
/** "Answering 100 emails costs about $1.44, and a day of …": two jobs of the home page, at the sizes assumed there. */
function jobsAt({ rates, limits, provider }: BoardRow): string | null {
  const [small, large] = [JOBS[0], JOBS[JOBS.length - 1]].map((job) => {
    const tokens = jobTokens(job.size, job.unit, provider);
    return rates && fits(limits, tokens) ? { what: job.doing(job.size), cost: money(jobCost(rates, tokens)) } : null;
  });
  return small && large && `${small.what} costs about ${small.cost}, and ${large.what.charAt(0).toLowerCase()}${large.what.slice(1)} about ${large.cost}.`;
}
/** "release date, limits and price" from the parts that apply. */
const list = (parts: unknown[]) => new Intl.ListFormat("en-GB").format(parts.filter((part): part is string => typeof part === "string"));

const UNAVAILABLE: Metadata = { title: "Model data temporarily unavailable", robots: { index: false } };
const describeProfile = (v: ProfileView) => v.tagline ?? `Specifications, pricing and documented limits of ${v.name}, read from ${LABS[v.provider]}’s documentation.`;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const id = (await params).model;
  const data = await getProfile(id);
  if (data && data !== "missing") {
    const v = profileView(data, today()), title = `${v.name}: price, limits and test results`;
    return { title, description: describeProfile(v), alternates: { canonical: `/models/${v.id}` }, openGraph: { title, description: describeProfile(v), url: `/models/${v.id}` } };
  }
  const catalog = await catalogModel(id);
  if (!catalog.model && !catalog.unavailable && data === "missing") {
    const entry = historyFor(id);
    if (entry?.name && entry.released) {
      const limits = !!(entry.context || entry.maxOutput), price = !!recordedPrice(entry, today()), status = lifecycleLabel(lifecycle(entry, today()));
      const title = `${entry.name}: ${list(["release date", limits && "limits", price && "price", !limits && !price && "history"])}`;
      const description = `${entry.name} by ${LABS[entry.provider]}. ${releaseWord(entry, today())} ${formatRelease(entry.released)}.${status ? ` ${status}.` : ""} ${limits || price ? `With its ${list([entry.context && "context window", entry.maxOutput && "output limit", price && "price"])}, and links` : "With links"} to the sources.`;
      return { title, description, alternates: { canonical: `/models/${entry.id}` }, openGraph: { title, description, url: `/models/${entry.id}` } };
    }
    if (entry && (await recordedPage(id, entry)) === null) return UNAVAILABLE;
  }
  if (catalog.model) {
    const { id: own, provider } = catalog.model;
    const description = `${catalog.model.displayName} (${publishedId(own, historyFor(own, provider), true)}) in the tracked ${LABS[catalog.model.provider]} catalog: context window, output limit and documented capabilities.`;
    return { title: `${catalog.model.displayName}: tracked model`, description, alternates: { canonical: `/models/${catalog.model.id}` }, openGraph: { title: `${catalog.model.displayName}: tracked model`, description, url: `/models/${catalog.model.id}` } };
  }
  return data === null || catalog.unavailable ? UNAVAILABLE : { title: "Model not found", robots: { index: false } };
}

// One catalog read per request, shared by the metadata and the page.
const catalogModel = cache((id: string) => readCatalogModel(id));

/** The ID a recorded model without a row under `id` is shown at; null when a failed read leaves that unknown. */
const recordedPage = cache((id: string, entry: ModelHistory) => pageIdFor(id, entry, async (other) => {
  const profile = await getProfile(other), catalog = await catalogModel(other);
  if ((profile && profile !== "missing") || catalog.model?.provider === entry.provider) return true;
  return profile === null || catalog.unavailable ? null : false;
}));

/** What happened to a model after its release, from the recorded dates. Nothing for a current model. */
function LifecycleNote({ entry }: { entry: ModelHistory | null }) {
  if (!entry) return null;
  const { stage, on } = lifecycle(entry, today()), lab = LABS[entry.provider];
  const text = stage === "never-in-api" ? `${lab} never offered this model through its API.`
    : stage === "retired" ? `${lab} retired this model on ${formatDay(on!)}. Its ID no longer reaches it.`
    : stage === "ended" ? `${lab} no longer offers this model. We found no published end date.`
    : stage === "retiring" ? `${lab} will shut this model down on ${formatDay(on!)}.`
    : stage === "deprecated" ? (on ? `${lab} deprecated this model on ${formatDay(on)} and has not given a shutdown date.` : `${lab} lists this model as deprecated, without a date.`)
    : entry.earliestShutdown ? `${lab} lists ${formatDay(entry.earliestShutdown)} as the earliest day it may shut this model down.` : null;
  if (!text) return null;
  const next = entry.replacement ? historyFor(entry.replacement, entry.provider) : null;
  return <p role="status" className="frontier-source-note needs-review">{text}{entry.replacement && <> The replacement it names is <Link href={`/models/${entry.replacement}`} className="underline underline-offset-4">{entry.replacement}</Link>{next && !lifecycle(next, today()).available ? ", which is no longer available either" : ""}.</>}</p>;
}

/**
 * A model with no lineup profile: its provider does not list it in the current
 * lineup. `model` is its catalog row and `entry` its recorded history; at
 * least one exists. Catalog facts are recorded when the model is first listed
 * and are labelled as such: they are not re-verified like lineup models. The
 * history fills only what the catalog does not hold.
 * `listed` is null when the lineups could not be read.
 */
function CatalogProfile({ model, entry, pick, listed, storedUrl }: { model: CatalogModel | null; entry: ModelHistory | null; pick: { id: string; name: string } | null; listed: boolean | null; storedUrl: string | null }) {
  const own: { id: string; name: string; provider: Provider } = model ? { id: model.id, name: model.displayName, provider: model.provider } : { id: entry!.id, name: entry!.name ?? entry!.id, provider: entry!.provider };
  const lab = LABS[own.provider], provider = getProviderMeta(own.provider).label, asOf = today();
  const tracked = formatTrackedDate(model?.firstSeenAt), state = entry && lifecycle(entry, asOf);
  const capabilities = trueCapabilities(model?.capabilities ?? null).filter((key) => key !== "documented").map(capabilityLabel);
  const price = pagePrice(model, entry, asOf);
  const context = model?.contextWindow ?? entry?.context ?? null, longest = model?.maxOutput ?? entry?.maxOutput ?? null;
  const next = entry?.nextPrice && entry.nextPrice.from > asOf ? entry.nextPrice : null;
  const released = entry?.released ? formatRelease(entry.released) : null, word = entry ? releaseWord(entry, asOf) : "Released";
  const { official, sources } = recordedSources(model, entry, storedUrl);
  const apiId = publishedId(own.id, entry, !!model), otherIds = entry ? [entry.id, ...entry.aliases].filter((id) => id !== own.id && id !== apiId) : [];
  const row = (label: string, value: string | false | null | undefined): [string, string][] => (value ? [[label, value]] : []);
  const specs: [string, string][] = [
    ...row("Model ID", apiId ?? "No published API ID"),
    ...row("Also called", otherIds.join(", ")),
    ...row("Alias of", entry?.aliasOf),
    ["Context window", formatContext(context)],
    ["Maximum output", formatContext(longest)],
    ...row("API access", entry?.access),
    ...row("Price conditions", price?.recorded && entry!.priceNote),
    ...row(next ? `Price from ${formatDay(next.from)}` : "", next && `${usd(next.in)} / ${usd(next.out)} per 1M tokens`),
    ...row("Documented capabilities", model && (capabilities.join(", ") || "None reported")),
    ...row(word, released && `${released}${entry!.independentDate ? ", as dated by Epoch AI" : ""}`),
    ...row("Deprecated", entry?.deprecated ? formatDay(entry.deprecated) : entry?.undated === "deprecated" && "Yes, without a date"),
    ...row(state?.stage === "retired" ? "Retired" : "Shuts down", entry?.retired && formatDay(entry.retired)),
    ...row("Earliest shutdown", entry?.earliestShutdown && formatDay(entry.earliestShutdown)),
    ...row("Status", entry?.undated === "ended" && "No longer offered, end date not found"),
    ...row("First tracked", model && (tracked ? `${tracked} UTC` : "Not reported")),
  ];
  const figures: [string, string | null, string][] = [
    ["Price per 1M tokens", price?.text ?? null, price ? `sent / written, ${price.when}` : ""],
    ["Context window", context ? shortTokens(context) : null, "tokens"],
    ["Longest answer", longest ? shortTokens(longest) : null, "tokens"],
    released || !model ? [word, released, ""] : ["Tracked since", tracked, "UTC"],
  ];
  return <article className="frontier-page model-page provider-scope" style={getProviderStyle(own.provider)} data-catalog-model={own.id}>
    <Link href={`/${own.provider}/models`} className="frontier-back">← {provider} model catalog</Link>
    <header className="model-head">
      <h1>{own.name}</h1>
      <p className="model-lab"><span className="provider-dot" aria-hidden />{lab}{listed === false ? ", not in the current lineup" : ""}</p>
      <LifecycleNote entry={entry} />
      {entry?.note && <p>{entry.note}</p>}
      <p>{model ? <>These facts were read from {lab}’s documentation when the tracker first listed the model{entry ? <>, and the recorded history on {formatDay(entry.checkedOn)}</> : ""}. {official ? "They are not checked again, so look at the official page before you rely on them." : `They are not checked again, and ${lab} has removed the model’s own page.`}</> : <>Recorded on {formatDay(entry!.checkedOn)} from the sources below. The tracker does not poll this model, so nothing here updates by itself.</>}</p>
      {pick && pick.id !== own.id && <p>Checked every two hours: <Link href={`/models/${pick.id}`} className="underline underline-offset-4">{pick.name}</Link>, the first model of the current lineup.</p>}
    </header>
    <dl className="model-figures">{figures.map(([label, value, unit]) => <div key={label}><dt>{label}</dt><dd data-field-state={value ? undefined : "pending"}>{value ?? "Not reported"}{value && unit && <small>{unit}</small>}</dd></div>)}</dl>
    <section className="model-part" aria-labelledby="specs-heading"><h2 id="specs-heading">What it can do</h2><dl className="model-specs">{specs.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl></section>
    <ModelBenchmarks model={own} />
    <section className="model-part" aria-labelledby="sources-heading"><div><h2 id="sources-heading">Check it yourself</h2><p>{!official ? "Where the facts on this page come from." : entry ? "The official page decides what is true today. The recorded dates come from the other links." : "The official page decides what is true today."}</p></div><ul className="model-links">{sources.map((source) => <li key={source.url}><a href={source.url}>{source.label}<ArrowUpRight size={18} aria-hidden /></a></li>)}<li><Link href={`/${own.provider}/models`}>All tracked {provider} models<ArrowRight size={18} aria-hidden /></Link></li></ul></section>
  </article>;
}

export default async function ModelProfile({ params }: Props) {
  const id = (await params).model;
  const data = await getProfile(id);
  if (!data || data === "missing") {
    // No lineup profile. Any other tracked model still gets its catalog page.
    // A model from before the tracker, or one it never polled, has its recorded history.
    const catalog = await catalogModel(id), entry = historyFor(id, catalog.model?.provider);
    const recorded = !catalog.unavailable && data === "missing" && !catalog.model ? entry : null;
    const page = recorded ? await recordedPage(id, recorded) : id;
    if (page !== null && page !== id) redirect(`/models/${page}`);
    if (catalog.model || (recorded?.name && recorded.released)) {
      const from = catalog.model?.provider ?? recorded!.provider;
      const provider = lineupView(await getLineup(), today())?.find((p) => p.provider === from);
      const current = provider ? [provider.flagship, ...provider.others].find((m) => m?.id === id) ?? null : null;
      return <CatalogProfile model={catalog.model} entry={entry} pick={provider?.flagship ?? null} listed={provider?.status === "listed" ? !!current : null} storedUrl={current?.url ?? null} />;
    }
    if (data === null || catalog.unavailable || page === null) return <div className="frontier-page"><h1>Model data temporarily unavailable</h1><p>We could not look up {id}. Please try again when the tracker reconnects.</p><Link href="/compare">Compare available profiles</Link></div>;
    notFound();
  }
  const v = withRecordedEnd(profileView(data, today()), today());
  const lab = LABS[v.provider], price = v.price, row = boardRow(v, today()), jobs = v.archived ? null : jobsAt(row), { output, availability } = v.values;
  const lineup = lineupModels(lineupView(await getLineup(), today()));
  const own = lineup.filter((m) => m.provider === v.provider), family = own.some((m) => m.id === v.id) ? own : [v];
  // The button compares this model with what a reader would weigh it against.
  const rivals = lineup.filter((m) => m.flagship && m.provider !== v.provider);
  const against = v.flagship || !family[0]?.flagship ? rivals : [family[0], ...rivals];
  const specs: [string, keyof typeof v.fields][] = [["Reads", "inputs"], ["Writes", "outputs"], ["Context budget", "context"], ["Longest answer", "output"], ["Reasoning", "reasoning"], ["Where to get it", "access"], ["Status", "availability"]];
  const history = historyFor(v.id, v.provider);
  const released = availability?.releasedOn ?? history?.released, longest = v.fields.output;
  const sources = [...v.sources, ...(v.archived ? history?.sources ?? [] : []).filter((source) => !v.sources.some((own) => own.url === source.url))];
  return <article className="frontier-page model-page provider-scope" style={getProviderStyle(v.provider)} data-model-id={v.id} data-flagship={v.flagship ? "true" : undefined}>
    <Link href="/" className="frontier-back">← All models</Link>
    <header className="model-head">
      <h1>{v.name}</h1>
      <p className="model-lab"><span className="provider-dot" aria-hidden />{lab}{v.archived ? ", no longer in the current lineup" : v.flagship ? " flagship" : ""}</p>
      {v.tagline && <p>{v.tagline}</p>}
      {v.archived && <p role="status" className="frontier-source-note needs-review">{lab} no longer lists this model in its current lineup. The values below are the last the tracker verified, each with its own date; they are not checked again.</p>}
      <LifecycleNote entry={history} />
      <Link href={compareHref([v.id, ...against.map((m) => m.id)])} className="frontier-button">Compare {v.name} <ArrowRight size={18} aria-hidden /></Link>
    </header>
    <dl className="model-figures">
      <div><dt>Price per 1M tokens</dt><dd data-field-state={row.price.state} title={row.price.title}>{row.price.parts ? row.price.parts.join(" / ") : row.price.text}{row.price.parts && <small>sent / written{row.condition ? `, ${row.condition.charAt(0).toLowerCase()}${row.condition.slice(1)}` : ""}</small>}</dd></div>
      <div><dt>Context window</dt><dd data-field-state={row.context.state} title={row.context.title}>{row.context.text}{row.context.state !== "pending" && <small>tokens</small>}</dd></div>
      <div><dt>Longest answer</dt><dd data-field-state={longest.state} title={longest.text}>{output ? shortTokens(output.tokens) : longest.text}{output && <small>tokens{output.extended ? `, up to ${shortTokens(output.extended)} in an extended mode` : ""}</small>}</dd></div>
      <div><dt>Released</dt><dd data-field-state={availability?.releasedOn ? v.fields.availability.state : released ? undefined : "pending"}>{released ? formatRelease(released) : "Not stated"}</dd></div>
    </dl>
    <section className="model-part" aria-labelledby="price-heading">
      <div><h2 id="price-heading">What it costs</h2>{jobs && <p>{jobs} <Link href="/#cost-heading">See every job, and what we assume</Link></p>}<p {...fieldProps(price)}>{price.conditions ? `${price.conditions} ` : ""}Chat subscriptions are priced separately.{price.dated ? ` Price ${price.dated}.` : ""}</p>{price.state === "kept" && <p className="field-caveat">{price.note}</p>}</div>
      <PriceLanes models={family} asOf={today()} current={family.length > 1 ? v.id : undefined} />
    </section>
    <section className="model-part" aria-labelledby="specs-heading">
      <div><h2 id="specs-heading">What it can do</h2>{v.tradeoffs.length > 0 && <ul className="model-know" aria-label="Worth knowing">{v.tradeoffs.map((text) => <li key={text}>{text}</li>)}</ul>}</div>
      <dl className="model-specs">{specs.map(([label, name]) => <div key={label}><dt>{label}</dt><dd {...fieldProps(v.fields[name])}><FieldText field={v.fields[name]} /></dd></div>)}</dl>
    </section>
    <ModelBenchmarks model={{ id: v.id, name: v.name, provider: v.provider }} />
    <section className="model-part" aria-labelledby="sources-heading">
      <div><h2 id="sources-heading">Check it yourself</h2><p>The lab’s own documentation decides what is true today.</p></div>
      <ul className="model-links">{sources.map((source) => <li key={source.url}><a href={source.url}>{source.label}<ArrowUpRight size={18} aria-hidden /></a></li>)}<li><Link href={`/${v.provider}/models`}>All tracked {getProviderMeta(v.provider).label} models<ArrowRight size={18} aria-hidden /></Link></li></ul>
    </section>
    <LineupSourceNote models={[v]} />
  </article>;
}
