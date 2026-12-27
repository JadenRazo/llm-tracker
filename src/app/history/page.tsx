// /history: every model on record from the three labs, newest first. One page, no
// paging: some 270 short rows, all links, complete without JavaScript.

import type { Metadata } from "next";
import Link from "next/link";
import { DataUnavailable } from "@/components/ui/data-unavailable";
import { ModelYears } from "@/components/history/model-years";
import { YearBars } from "@/components/history/year-bars";
import { Container } from "@/components/ui/container";
import { PageHeader } from "@/components/ui/page-header";
import { FIRST_YEAR, LEFT_OUT, byYear, counts } from "@/lib/model-timeline";
import { getTimeline } from "@/lib/model-timeline-read";
import { getLineup } from "@/lib/lineup/read";
import { readScores } from "@/lib/season-read";
import { getProviderMeta, getProviderStyle } from "@/lib/provider-meta";
import { PROVIDERS, isProvider } from "@/lib/providers";

// The catalog and the lineups come from the database; the CDN owns caching (next.config.ts).
export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Every AI model on record, by release date",
  description: `Every Claude, OpenAI and Gemini model on record since ${FIRST_YEAR}, by the day it was released.`,
  alternates: { canonical: "/history" },
};

export default async function HistoryPage({ searchParams }: { searchParams: Promise<{ lab?: string | string[] }> }) {
  const { lab } = await searchParams, chosen = isProvider(lab) ? lab : null;
  const known = await getTimeline(), scores = known && await readScores(known), lineups = await getLineup(), now = new Date();
  const released = known?.models.filter(counts) ?? [], count = (provider: string) => released.filter((model) => model.provider === provider).length;
  const years = byYear((known?.models ?? []).filter((model) => !chosen || model.provider === chosen), now.getUTCFullYear());
  const undated = known?.undated.filter((model) => !chosen || model.provider === chosen) ?? [];

  return (
    <Container className="history-page">
      <PageHeader title="Every model on record, by date" description={known ? `${released.length} models from three labs since ${FIRST_YEAR}. Each name leads to its page, with its price, its limits and its sources.` : undefined} />
      {!known || !scores ? <DataUnavailable what="The list of models" /> : (
        <>
          <nav className="history-labs" aria-label="Lab">
            <Link href="/history" scroll={false} prefetch={false} aria-current={chosen ? undefined : "true"}>All labs <span>{released.length}</span></Link>
            {PROVIDERS.map((provider) => <Link key={provider} href={`/history?lab=${provider}`} scroll={false} prefetch={false} aria-current={chosen === provider ? "true" : undefined} style={getProviderStyle(provider)}><span className="provider-dot" aria-hidden />{getProviderMeta(provider).label} <span>{count(provider)}</span></Link>)}
          </nav>
          <YearBars years={years} style={chosen ? getProviderStyle(chosen) : undefined} />
          <ModelYears years={years} scores={scores} lineups={lineups} today={now.toISOString().slice(0, 10)} />
          <section className="history-note" aria-labelledby="missing-heading">
            <h2 id="missing-heading">What is not here</h2>
            <p>A date is the day a model opened in the lab’s API, or its launch when it never opened there. It is never guessed, so a model without a published date has no place in the list.</p>
            <p>The numbers count released models. An alias of another model, or a model that was only announced, is listed and not counted.</p>
            {undated.length > 0 && <p>No release date published: {undated.map((model, i) => <span key={model.id}>{i > 0 && ", "}<Link href={`/models/${model.id}`} prefetch={false}>{model.name}</Link></span>)}.</p>}
            <p>Left out on purpose: {LEFT_OUT.join("; ")}.</p>
          </section>
        </>
      )}
    </Container>
  );
}
