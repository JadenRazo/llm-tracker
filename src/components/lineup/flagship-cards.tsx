import Link from "next/link";
import { ArrowRight, ArrowUpRight } from "lucide-react";
import { DataUnavailable } from "@/components/ui/data-unavailable";
import { LABS } from "@/lib/model-directory";
import { getProviderStyle } from "@/lib/provider-meta";
import type { ProviderView } from "@/lib/lineup/view";
import { FieldText, fieldProps } from "./field-text";

/** One card per provider: the first model of its current lineup. */
export function FlagshipCards({ providers }: { providers: readonly ProviderView[] }) {
  const listed = providers.filter((p) => p.flagship);
  return (
    <>
    <nav className="frontier-quick-links" aria-label="Flagship model profiles">
      {listed.map(({ flagship: m }) => <Link key={m!.id} href={`/models/${m!.id}`} style={getProviderStyle(m!.provider)}><span className="provider-label"><span className="provider-dot" aria-hidden />{m!.name}</span><ArrowUpRight size={16} aria-hidden /></Link>)}
    </nav>
    <div className="frontier-cards">
      {providers.map(({ provider, flagship: m }) => {
        const lab = LABS[provider];
        if (!m) return <div key={provider} className="frontier-card" style={getProviderStyle(provider)}><DataUnavailable what={`The ${lab} lineup`} /></div>;
        const context = m.fields.context, price = m.price;
        return (
          <article className="frontier-card" key={m.id} style={getProviderStyle(provider)} data-model-id={m.id} data-flagship="true">
            <div className="frontier-lab"><span className="provider-dot" aria-hidden />{lab}</div>
            <h3><Link href={`/models/${m.id}`}>{m.name}<ArrowUpRight size={20} aria-hidden /></Link></h3>
            <p className="frontier-focus">First in {lab}’s current lineup</p>
            {m.tagline && <p className="frontier-summary">{m.tagline}</p>}
            <dl className="frontier-card-specs">
              <div><dt>Context</dt><dd {...fieldProps(context)}><FieldText field={context} /></dd></div>
              <div><dt>Base API / 1M tokens</dt><dd {...fieldProps(price)}><FieldText field={price} text={price.input && price.output ? `${price.input} in · ${price.output} out` : price.text} /></dd></div>
            </dl>
            <p className="frontier-price-note">{price.cardNote}</p>
            <Link href={`/models/${m.id}`} className="frontier-card-link">Strengths &amp; tradeoffs <ArrowRight size={17} aria-hidden /></Link>
          </article>
        );
      })}
    </div>
    </>
  );
}
