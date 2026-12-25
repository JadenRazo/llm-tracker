import type { Metadata } from "next";
import { cache } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight, ArrowUpRight } from "lucide-react";
import { getLineup, getProfile } from "@/lib/lineup/read";
import { formatDay, lineupModels, lineupView, profileView, type ProfileView } from "@/lib/lineup/view";
import { boardRow, shortTokens } from "@/lib/lineup/board";
import { compareHref } from "@/lib/benchmarks/selection";
import { getProviderMeta, getProviderStyle } from "@/lib/provider-meta";
import { FieldText, fieldProps } from "@/components/lineup/field-text";
import { LineupSourceNote } from "@/components/lineup/source-note";
import { ModelBenchmarks } from "@/components/benchmarks/model-benchmarks";
import { PriceLanes } from "@/components/benchmarks/price-lanes";
import "@/components/model/model-page.css";
import { LABS, catalogPrice, officialModelPage, readCatalogModel, type CatalogModel } from "@/lib/model-directory";
import { capabilityLabel, formatContext, formatTrackedDate, trueCapabilities } from "@/lib/model-catalog";

export const dynamic = "force-dynamic";
type Props = { params: Promise<{ model: string }> };
const today = () => new Date().toISOString().slice(0, 10);

const describeProfile = (v: ProfileView) => v.tagline ?? `Specifications, pricing and documented limits of ${v.name}, read from ${LABS[v.provider]}’s documentation.`;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const id = (await params).model;
  const data = await getProfile(id);
  if (data && data !== "missing") {
    const v = profileView(data, today()), title = `${v.name}: price, limits and test results`;
    return { title, description: describeProfile(v), alternates: { canonical: `/models/${v.id}` }, openGraph: { title, description: describeProfile(v), url: `/models/${v.id}` } };
  }
  const catalog = await catalogModel(id);
  if (catalog.model) {
    const description = `${catalog.model.displayName} (${catalog.model.id}) in the tracked ${LABS[catalog.model.provider]} catalog: context window, output limit and documented capabilities.`;
    return { title: `${catalog.model.displayName}: tracked model`, description, alternates: { canonical: `/models/${catalog.model.id}` }, openGraph: { title: `${catalog.model.displayName}: tracked model`, description, url: `/models/${catalog.model.id}` } };
  }
  return data === null || catalog.unavailable ? { title: "Model data temporarily unavailable", robots: { index: false } } : { title: "Model not found", robots: { index: false } };
}

// One catalog read per request, shared by the metadata and the page.
const catalogModel = cache((id: string) => readCatalogModel(id));

/**
 * A tracked model with no lineup profile: its provider does not list it in the
 * current lineup. Catalog facts are recorded when the model is first listed and
 * are labelled as such: they are not re-verified like lineup models.
 * `listed` is null when the lineups could not be read.
 */
function CatalogProfile({ model, pick, listed, storedUrl }: { model: CatalogModel; pick: { id: string; name: string } | null; listed: boolean | null; storedUrl: string | null }) {
  const lab = LABS[model.provider], provider = getProviderMeta(model.provider).label;
  const tracked = formatTrackedDate(model.firstSeenAt);
  const capabilities = trueCapabilities(model.capabilities).filter((key) => key !== "documented").map(capabilityLabel);
  const input = catalogPrice(model.pricingIn), output = catalogPrice(model.pricingOut);
  const official = officialModelPage(model.provider, model.id, storedUrl);
  const specs: [string, string][] = [
    ["Model ID", model.id],
    ["Context window", formatContext(model.contextWindow)],
    ["Maximum output", formatContext(model.maxOutput)],
    ["Documented capabilities", capabilities.length ? capabilities.join(", ") : "None reported"],
    ["First tracked", tracked ? `${tracked} UTC` : "Not reported"],
  ];
  const figures: [string, string | null, string][] = [
    ["Price per 1M tokens", input && output ? `$${input} / $${output}` : null, "sent / written, as first recorded"],
    ["Context window", model.contextWindow ? shortTokens(model.contextWindow) : null, "tokens"],
    ["Longest answer", model.maxOutput ? shortTokens(model.maxOutput) : null, "tokens"],
    ["Tracked since", tracked, "UTC"],
  ];
  return <article className="frontier-page model-page provider-scope" style={getProviderStyle(model.provider)} data-catalog-model={model.id}>
    <Link href={`/${model.provider}/models`} className="frontier-back">← {provider} model catalog</Link>
    <header className="model-head">
      <h1>{model.displayName}</h1>
      <p className="model-lab"><span className="provider-dot" aria-hidden />{lab}{listed === false ? ", not in the current lineup" : ""}</p>
      <p>These facts were read from {lab}’s documentation when the model first appeared. They are not checked again, so look at the official page before you rely on them.</p>
      {pick && pick.id !== model.id && <p>Checked every two hours: <Link href={`/models/${pick.id}`} className="underline underline-offset-4">{pick.name}</Link>, the first model of the current lineup.</p>}
    </header>
    <dl className="model-figures">{figures.map(([label, value, unit]) => <div key={label}><dt>{label}</dt><dd data-field-state={value ? undefined : "pending"}>{value ?? "Not reported"}{value && <small>{unit}</small>}</dd></div>)}</dl>
    <section className="model-part" aria-labelledby="specs-heading"><h2 id="specs-heading">What it can do</h2><dl className="model-specs">{specs.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl></section>
    <ModelBenchmarks model={{ id: model.id, name: model.displayName, provider: model.provider }} />
    <section className="model-part" aria-labelledby="sources-heading"><div><h2 id="sources-heading">Check it yourself</h2><p>The official page decides what is true today.</p></div><ul className="model-links"><li><a href={official.url}>{official.label}<ArrowUpRight size={18} aria-hidden /></a></li><li><Link href={`/${model.provider}/models`}>All tracked {provider} models<ArrowRight size={18} aria-hidden /></Link></li></ul></section>
  </article>;
}

export default async function ModelProfile({ params }: Props) {
  const id = (await params).model;
  const data = await getProfile(id);
  if (!data || data === "missing") {
    // No lineup profile. Any other tracked model still gets its catalog page.
    const catalog = await catalogModel(id);
    if (catalog.model) {
      const provider = lineupView(await getLineup(), today())?.find((p) => p.provider === catalog.model!.provider);
      const entry = provider ? [provider.flagship, ...provider.others].find((m) => m?.id === id) ?? null : null;
      return <CatalogProfile model={catalog.model} pick={provider?.flagship ?? null} listed={provider?.status === "listed" ? !!entry : null} storedUrl={entry?.url ?? null} />;
    }
    if (data === null || catalog.unavailable) return <div className="frontier-page"><h1>Model data temporarily unavailable</h1><p>We could not look up {id}. Please try again when the tracker reconnects.</p><Link href="/compare">Compare available profiles</Link></div>;
    notFound();
  }
  const v = profileView(data, today());
  const lab = LABS[v.provider], price = v.price, row = boardRow(v, today()), { output, availability } = v.values;
  const lineup = lineupModels(lineupView(await getLineup(), today()));
  const own = lineup.filter((m) => m.provider === v.provider), family = own.some((m) => m.id === v.id) ? own : [v];
  // The button compares this model with what a reader would weigh it against.
  const rivals = lineup.filter((m) => m.flagship && m.provider !== v.provider);
  const against = v.flagship || !family[0]?.flagship ? rivals : [family[0], ...rivals];
  const specs: [string, keyof typeof v.fields][] = [["Reads", "inputs"], ["Writes", "outputs"], ["Context budget", "context"], ["Longest answer", "output"], ["Reasoning", "reasoning"], ["Where to get it", "access"], ["Status", "availability"]];
  const released = availability?.releasedOn, longest = v.fields.output;
  return <article className="frontier-page model-page provider-scope" style={getProviderStyle(v.provider)} data-model-id={v.id} data-flagship={v.flagship ? "true" : undefined}>
    <Link href="/" className="frontier-back">← All models</Link>
    <header className="model-head">
      <h1>{v.name}</h1>
      <p className="model-lab"><span className="provider-dot" aria-hidden />{lab}{v.archived ? ", no longer in the current lineup" : v.flagship ? " flagship" : ""}</p>
      {v.tagline && <p>{v.tagline}</p>}
      {v.archived && <p role="status" className="frontier-source-note needs-review">{lab} no longer lists this model in its current lineup. The values below are the last the tracker verified, each with its own date; they are not checked again.</p>}
      <Link href={compareHref([v.id, ...against.map((m) => m.id)])} className="frontier-button">Compare {v.name} <ArrowRight size={18} aria-hidden /></Link>
    </header>
    <dl className="model-figures">
      <div><dt>Price per 1M tokens</dt><dd data-field-state={row.price.state} title={row.price.title}>{row.price.parts ? row.price.parts.join(" / ") : row.price.text}{row.price.parts && <small>sent / written{row.condition ? `, ${row.condition.charAt(0).toLowerCase()}${row.condition.slice(1)}` : ""}</small>}</dd></div>
      <div><dt>Context window</dt><dd data-field-state={row.context.state} title={row.context.title}>{row.context.text}{row.context.state !== "pending" && <small>tokens</small>}</dd></div>
      <div><dt>Longest answer</dt><dd data-field-state={longest.state} title={longest.text}>{output ? shortTokens(output.tokens) : longest.text}{output && <small>tokens{output.extended ? `, up to ${shortTokens(output.extended)} in an extended mode` : ""}</small>}</dd></div>
      <div><dt>Released</dt><dd data-field-state={released ? v.fields.availability.state : "pending"}>{released ? formatDay(released) : "Not stated"}</dd></div>
    </dl>
    <section className="model-part" aria-labelledby="price-heading">
      <div><h2 id="price-heading">What it costs</h2><p {...fieldProps(price)}>{price.conditions ? `${price.conditions} ` : ""}Chat subscriptions are priced separately.{price.dated ? ` Price ${price.dated}.` : ""}</p>{price.state === "kept" && <p className="field-caveat">{price.note}</p>}</div>
      <PriceLanes models={family} asOf={today()} current={family.length > 1 ? v.id : undefined} />
    </section>
    <section className="model-part" aria-labelledby="specs-heading">
      <div><h2 id="specs-heading">What it can do</h2>{v.tradeoffs.length > 0 && <ul className="model-know" aria-label="Worth knowing">{v.tradeoffs.map((text) => <li key={text}>{text}</li>)}</ul>}</div>
      <dl className="model-specs">{specs.map(([label, name]) => <div key={label}><dt>{label}</dt><dd {...fieldProps(v.fields[name])}><FieldText field={v.fields[name]} /></dd></div>)}</dl>
    </section>
    <ModelBenchmarks model={{ id: v.id, name: v.name, provider: v.provider }} />
    <section className="model-part" aria-labelledby="sources-heading">
      <div><h2 id="sources-heading">Check it yourself</h2><p>The lab’s own documentation decides what is true today.</p></div>
      <ul className="model-links">{v.sources.map((source) => <li key={source.url}><a href={source.url}>{source.label}<ArrowUpRight size={18} aria-hidden /></a></li>)}<li><Link href={`/${v.provider}/models`}>All tracked {getProviderMeta(v.provider).label} models<ArrowRight size={18} aria-hidden /></Link></li></ul>
    </section>
    <LineupSourceNote models={[v]} />
  </article>;
}
