import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { listTips } from "@/lib/content";
import { Container } from "@/components/ui/container";
import { EmptyState } from "@/components/ui/empty-state";
import { ArticleList } from "@/components/ui/article-list";
import { PageHeader } from "@/components/ui/page-header";
import { PROVIDERS } from "@/lib/providers";
import { parseProviderParam } from "@/lib/provider-route";
import { getProviderMeta } from "@/lib/provider-meta";

interface PageProps {
  params: Promise<{ provider: string }>;
}

export function generateStaticParams() {
  return PROVIDERS.map((provider) => ({ provider }));
}

export async function generateMetadata({
  params,
}: PageProps): Promise<Metadata> {
  const { provider } = await params;
  const p = parseProviderParam(provider);
  return p
    ? { title: `${getProviderMeta(p).label} tips`, description: `Short tips for ${getProviderMeta(p).toolName}, one idea at a time, each a minute to read.` }
    : { title: "Not found" };
}

export default async function TipsPage({ params }: PageProps) {
  const { provider: raw } = await params;
  const provider = parseProviderParam(raw);
  if (!provider) notFound();

  const meta = getProviderMeta(provider);
  const tips = listTips().filter((t) => t.frontmatter.provider === provider);

  return (
    <Container>
      <PageHeader
        title={`${meta.label} tips`}
        description="One idea at a time, each a minute to read."
      />

      {tips.length === 0 ? (
        <EmptyState
          title={`No ${meta.label} tips yet`}
          description={`Tips for ${meta.label} will appear here once they are written.`}
          hint="Open a PR to contribute one."
        />
      ) : (
        <ArticleList base={`/${provider}/tips`} articles={tips} />
      )}
    </Container>
  );
}
