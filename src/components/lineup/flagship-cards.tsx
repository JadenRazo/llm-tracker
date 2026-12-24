import Link from "next/link";
import { ArrowRight, ArrowUpRight } from "lucide-react";
import { DataUnavailable } from "@/components/ui/data-unavailable";
import { LABS } from "@/lib/model-directory";
import { getProviderStyle } from "@/lib/provider-meta";
import { hasBothRates, type ProviderView } from "@/lib/lineup/view";
import { FieldText, fieldProps } from "./field-text";
import { LineupList } from "./lineup-list";

/**
 * One column per provider: the flagship card (the first model of its current
 * lineup), then the rest of the lineup as a compact list. The column root
 * carries the provider and the time of its last successful discovery.
 */
export function FlagshipCards({ providers }: { providers: readonly ProviderView[] }) {
  const listed = providers.filter((p) => p.flagship);
  // Wide screens join the cards into one sheet with the row labels written once.
  // That only reads correctly when every lab has a flagship with the same rows.
  const sheet = providers.length > 1 && providers.every((p) => p.flagship && hasBothRates(p.flagship.price));
  return (
    <>
    <nav className="frontier-quick-links" aria-label="Flagship model profiles">
      {listed.map(({ flagship: m }) => <Link key={m!.id} href={`/models/${m!.id}`} style={getProviderStyle(m!.provider)}><span className="provider-label"><span className="provider-dot" aria-hidden />{m!.name}</span><ArrowUpRight size={16} aria-hidden /></Link>)}
    </nav>
    <div className={sheet ? "frontier-cards frontier-sheet" : "frontier-cards"}>
      {providers.map(({ provider, flagship: m, others, discoveredAt }) => {
        const lab = LABS[provider];
        const column = { className: "lineup-column", style: getProviderStyle(provider), "data-lineup-provider": provider, "data-lineup-checked-at": discoveredAt ?? undefined };
        if (!m) return <section key={provider} {...column} aria-label={`${lab} lineup`}><div className="frontier-card"><DataUnavailable what={`The ${lab} lineup`} /></div></section>;
        const { context, inputs, outputs } = m.fields, price = m.price;
        return (
          <section key={provider} {...column} aria-label={`${lab} lineup`}>
          <article className="frontier-card" data-model-id={m.id} data-flagship="true">
            <div className="frontier-lab"><span className="provider-dot" aria-hidden />{lab}</div>
            <h3><Link href={`/models/${m.id}`}>{m.name}<ArrowUpRight size={20} aria-hidden /></Link></h3>
            <p className="frontier-focus">First in {lab}’s current lineup</p>
            {m.tagline && <p className="frontier-summary">{m.tagline}</p>}
            <dl className="frontier-card-specs">
              <div><dt>Context</dt><dd {...fieldProps(context)}><FieldText field={context} /></dd></div>
              <div><dt>Inputs</dt><dd {...fieldProps(inputs)}><FieldText field={inputs} /></dd></div>
              <div><dt>Native output</dt><dd {...fieldProps(outputs)}><FieldText field={outputs} /></dd></div>
              {hasBothRates(price) ? (
                <>
                  <div className="spec-rate"><dt>Input / 1M tokens</dt><dd {...fieldProps(price)}><FieldText field={price} text={price.input} /></dd></div>
                  <div className="spec-rate"><dt>Output / 1M tokens</dt><dd {...fieldProps(price)}><FieldText field={price} text={price.output} /></dd></div>
                </>
              ) : (
                // A price that cannot be shown as two figures keeps one row, as tall as the two it stands for.
                <div className="spec-rate-whole"><dt>Base API / 1M tokens</dt><dd {...fieldProps(price)}><FieldText field={price} /></dd></div>
              )}
            </dl>
            <p className="frontier-price-note">{price.cardNote}</p>
            <Link href={`/models/${m.id}`} className="frontier-card-link">Strengths &amp; tradeoffs <ArrowRight size={17} aria-hidden /></Link>
          </article>
          <LineupList id={`lineup-more-${provider}`} lab={lab} models={others} />
          </section>
        );
      })}
    </div>
    </>
  );
}
