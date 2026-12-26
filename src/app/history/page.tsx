// /history: every model the three labs released, newest first. One page, no
// paging: some 220 short rows, all links, complete without JavaScript.

import type { Metadata } from "next";
import Link from "next/link";
import { DataUnavailable } from "@/components/ui/data-unavailable";
import { ModelYears } from "@/components/history/model-years";
import { YearBars } from "@/components/history/year-bars";
import { Container } from "@/components/ui/container";
import { PageHeader } from "@/components/ui/page-header";
import { FIRST_YEAR, byYear } from "@/lib/model-timeline";
import { getTimeline } from "@/lib/model-timeline-read";
import { getProviderMeta, getProviderStyle } from "@/lib/provider-meta";
import { PROVIDERS, isProvider } from "@/lib/providers";

// The catalog and the lineups come from the database; the CDN owns caching (next.config.ts).
export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Every AI model by release date",
  description: `Every Claude, OpenAI and Gemini model on record since ${FIRST_YEAR}, by the day it was released.`,
  alternates: { canonical: "/history" },
};

export default async function HistoryPage({ searchParams }: { searchParams: Promise<{ lab?: string | string[] }> }) {
  const { lab } = await searchParams, chosen = isProvider(lab) ? lab : null;
  const known = await getTimeline();
  const released = known?.models.filter((model) => !model.announced) ?? [], count = (provider: string) => released.filter((model) => model.provider === provider).length;
  const years = byYear((known?.models ?? []).filter((model) => !chosen || model.provider === chosen), new Date().getUTCFullYear());
  const undated = known?.undated.filter((model) => !chosen || model.provider === chosen) ?? [];

  return (
    <Container className="history-page">
      <PageHeader title="Every model, by date" description={known ? `${released.length} models from three labs since ${FIRST_YEAR}. Each name leads to its page, with its price, its limits and its sources.` : undefined} />
      {known === null ? <DataUnavailable what="The list of models" /> : (
        <>
          <nav className="history-labs" aria-label="Lab">
            <Link href="/history" scroll={false} prefetch={false} aria-current={chosen ? undefined : "true"}>All labs <span>{released.length}</span></Link>
            {PROVIDERS.map((provider) => <Link key={provider} href={`/history?lab=${provider}`} scroll={false} prefetch={false} aria-current={chosen === provider ? "true" : undefined} style={getProviderStyle(provider)}><span className="provider-dot" aria-hidden />{getProviderMeta(provider).label} <span>{count(provider)}</span></Link>)}
          </nav>
          <YearBars years={years} style={chosen ? getProviderStyle(chosen) : undefined} />
          <ModelYears years={years} />
          <section className="history-note" aria-labelledby="missing-heading">
            <h2 id="missing-heading">What is not here</h2>
            <p>A date is the day a model opened in the lab’s API, or its launch when it never opened there. It is never guessed: a model whose lab published no date is named here instead.</p>
            {undated.length > 0 && <p>No release date published: {undated.map((model, i) => <span key={model.id}>{i > 0 && ", "}<Link href={`/models/${model.id}`} prefetch={false}>{model.name}</Link></span>)}.</p>}
            <p>Left out on purpose: dated copies of a model already listed, the small GPT-3 models, PaLM, Imagen, Veo and older embedding models, most experimental Gemini versions, and models given only to selected partners without a public page.</p>
          </section>
        </>
      )}
    </Container>
  );
}
