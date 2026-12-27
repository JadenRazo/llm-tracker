import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { listGuides } from "@/lib/content";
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
    ? { title: `${getProviderMeta(p).label} guides`, description: `Longer walkthroughs for setting up and working with ${getProviderMeta(p).toolName}.` }
    : { title: "Not found" };
}

export default async function GuidesPage({ params }: PageProps) {
  const { provider: raw } = await params;
  const provider = parseProviderParam(raw);
  if (!provider) notFound();

  const meta = getProviderMeta(provider);
  const guides = listGuides().filter(
    (g) => g.frontmatter.provider === provider,
  );

  return (
    <Container>
      <PageHeader
        title={`${meta.label} guides`}
        description={`Longer walkthroughs for setting up and working with ${meta.toolName}.`}
      />

      {guides.length === 0 ? (
        <EmptyState
          title={`No ${meta.label} guides yet`}
          description={`Guides for ${meta.label} will appear here once they are written.`}
                  />
      ) : (
        <ArticleList base={`/${provider}/guides`} articles={guides} />
      )}
    </Container>
  );
}
