import Link from "next/link";

export function Footer() {
  return (
    <footer className="site-foot">
      <div>
        <nav aria-label="More">
          <Link href="/compare" prefetch={false}>Compare models</Link>
          <Link href="/history" prefetch={false}>Every model by date</Link>
          <Link href="/subscribe" prefetch={false}>Subscribe</Link>
          {/* /api/health is a route handler, not a page, so next/link does not
              apply. Labelled "Status JSON", not "API": it is a liveness probe,
              not a public API. */}
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a href="/api/health">Status JSON</a>
        </nav>
        <p className="foot-by">
          <span>
            Made by <a href="https://jadenrazo.dev">Jaden Razo</a> and <a href="https://raizhost.com">RaizHost</a>
          </span>
        </p>
        <p>
          Not affiliated with Anthropic, OpenAI or Google. Everything here is read from each provider&apos;s public docs,
          status pages, npm and GitHub.
        </p>
      </div>
    </footer>
  );
}
