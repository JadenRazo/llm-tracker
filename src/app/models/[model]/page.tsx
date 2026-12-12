import type { Metadata } from "next";
import { cache } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight, ArrowUpRight } from "lucide-react";
import { getLineup, getProfile } from "@/lib/lineup/read";
import { lineupView, profileView, type ProfileView } from "@/lib/lineup/view";
import { getProviderMeta, getProviderStyle } from "@/lib/provider-meta";
import { FieldText, fieldProps } from "@/components/lineup/field-text";
import { LineupSourceNote } from "@/components/lineup/source-note";
import { ModelBenchmarks } from "@/components/benchmarks/model-benchmarks";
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
    const v = profileView(data, today()), title = `${v.name}: strengths & tradeoffs`;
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
  return <article className="frontier-page provider-scope" style={getProviderStyle(model.provider)} data-catalog-model={model.id}>
    <Link href={`/${model.provider}/models`} className="frontier-back">← {provider} model catalog</Link>
    <header className="frontier-intro"><p className="frontier-lab"><span className="provider-dot" aria-hidden />{lab} · Tracked model</p><h1>{model.displayName}</h1><p>Listed in {lab}’s API documentation{tracked ? ` and tracked here since ${tracked}` : ""}. {listed === false ? `It is not in ${lab}’s current lineup, so the tracker does not re-verify it.` : "The tracker re-verifies only the models in each provider’s current lineup."}</p></header>
    <div className="profile-grid"><section><p className="intro-kicker">What this page shows</p><h2>Catalog facts, recorded once.</h2><p>The tracker reads each provider’s model list every two hours and records a model’s limits and capabilities when it first appears. These facts are not re-verified afterwards, so check the official page before relying on them.</p>{pick && pick.id !== model.id && <p>For a profile that is re-verified against official sources, see <Link href={`/models/${pick.id}`}>{pick.name}</Link>, the first model of {lab}’s current lineup.</p>}</section><section className="profile-specs"><h2>At a glance</h2><dl>{specs.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl></section></div>
    {input && output && <section className="profile-pricing"><div><p className="intro-kicker">Standard API pricing, as first recorded</p><h2>${input} input <span>/ ${output} output</span></h2><p>USD per million tokens{tracked ? ` · Recorded ${tracked}` : ""}</p></div><p>Recorded from the provider’s model page when this model was first tracked. Later price changes are not picked up here. Caching, batch and other service tiers have separate rates.</p></section>}
    <ModelBenchmarks model={{ id: model.id, name: model.displayName, provider: model.provider }} />
    <section className="profile-sources"><h2>Check the evidence</h2><p>The official page is the authority for current limits and prices.</p><div><a href={official.url}>{official.label}<ArrowUpRight size={15} aria-hidden /></a><Link href={`/${model.provider}/models`}>Browse the tracked {provider} catalog <ArrowRight size={15} aria-hidden /></Link></div></section>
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
  const lab = LABS[v.provider], price = v.price;
  const specs: [string, keyof typeof v.fields][] = [["Inputs", "inputs"], ["Native output", "outputs"], ["Context budget", "context"], ["Maximum output", "output"], ["Reasoning", "reasoning"], ["API access", "access"], ["Availability", "availability"]];
  return <article className="frontier-page provider-scope" style={getProviderStyle(v.provider)} data-model-id={v.id} data-flagship={v.flagship ? "true" : undefined}>
    <Link href="/" className="frontier-back">← All frontier models</Link>
    <header className="frontier-intro"><p className="frontier-lab"><span className="provider-dot" aria-hidden />{lab} · {v.archived ? "No longer in the current lineup" : v.flagship ? "First in the current lineup" : "In the current lineup"}</p><h1>{v.name}</h1>{v.tagline && <p>{v.tagline}</p>}
      {v.archived && <p role="status" className="frontier-source-note needs-review">{lab} no longer lists this model in its current lineup. The values below are the last the tracker verified, each with its own date; they are not checked again.</p>}
      <Link href="/compare" className="frontier-button">Compare the flagships of each lab <ArrowRight size={18} aria-hidden /></Link></header>
    <div className="profile-grid"><section><p className="intro-kicker">From the documented specifications</p><h2>Strengths</h2><p>{v.strengths.length ? v.strengths.join(" ") : "Compare the documented limits with your material, then test the model on representative tasks."}</p>{v.tradeoffs.length > 0 && <><h3>The tradeoff</h3><p>{v.tradeoffs.join(" ")}</p></>}<p className="profile-editorial">These notes follow the documented specifications, not test results, and leave out any value not yet verified. Independent benchmark results are listed below.</p></section>
      <section className="profile-specs"><h2>At a glance</h2><dl>{specs.map(([label, name]) => <div key={label}><dt>{label}</dt><dd {...fieldProps(v.fields[name])}><FieldText field={v.fields[name]} /></dd></div>)}</dl></section></div>
    <section className="profile-pricing"><div><p className="intro-kicker">Standard API pricing</p><h2 {...fieldProps(price)}>{price.input && price.output ? <>{price.input} input <span>/ {price.output} output</span></> : price.text}</h2><p>USD per million tokens{price.dated ? ` · ${price.dated}` : ""}</p>{price.state === "kept" && <p className="field-caveat">{price.note}</p>}</div><p>{price.conditions ? `${price.conditions} ` : ""}Chat subscription prices are separate.</p></section>
    <ModelBenchmarks model={{ id: v.id, name: v.name, provider: v.provider }} />
    <section className="profile-sources"><h2>Check the evidence</h2><p>The provider’s documentation is the authority for current limits and prices.</p><div>{v.sources.map((source) => <a key={source.url} href={source.url}>{source.label}<ArrowUpRight size={15} aria-hidden /></a>)}<Link href={`/${v.provider}/models`}>Browse the tracked {getProviderMeta(v.provider).label} catalog <ArrowRight size={15} aria-hidden /></Link></div></section>
    <LineupSourceNote models={[v]} />
  </article>;
}
