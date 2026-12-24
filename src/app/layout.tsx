import type { Metadata, Viewport } from "next";
import { Inter, JetBrains_Mono, Playfair_Display } from "next/font/google";
import "./globals.css";
import { Header } from "@/components/header";
import { providersWithContent } from "@/lib/content";
import { Footer } from "@/components/footer";

// Canonical site origin. Env-overridable (e.g. preview deploys) with a safe
// production default — non-secret, so no boot validation needed.
const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? "https://llm.raizhost.com";

// Self-hosted via next/font — fonts are downloaded at build time and served
// from /_next/static (immutable, same-origin), replacing the render-blocking
// Google Fonts CSS @import that added a third-party round-trip per page view.
// All three are variable fonts, so each ships as a single file.
const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});
const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-jetbrains-mono",
  display: "swap",
});
// Display headings render at weight 600 (see the text-display-* utilities and
// the h1–h6 base rule in globals.css).
const playfair = Playfair_Display({
  subsets: ["latin"],
  weight: "600",
  variable: "--font-playfair",
  display: "swap",
});
// The accent line of a page title is set in the italic at weight 500, the same
// treatment as raizhost.com. A separate call keeps it to one extra small file
// and leaves the upright face above unchanged.
const playfairItalic = Playfair_Display({
  subsets: ["latin"],
  weight: "500",
  style: "italic",
  variable: "--font-playfair-italic",
  display: "swap",
});

export const metadata: Metadata = {
  title: {
    default: "LLM Tracker — what's shipping across Claude, OpenAI & Gemini",
    template: "%s — LLM Tracker",
  },
  description:
    "Track releases, models, commands, and status across Claude, OpenAI, and Gemini, with links to the original sources.",
  metadataBase: new URL(SITE_URL),
  alternates: {
    canonical: "/",
    types: {
      "application/rss+xml": [
        { url: "/rss.xml", title: "LLM Tracker — all providers" },
        { url: "/claude/rss.xml", title: "LLM Tracker — Claude" },
        { url: "/openai/rss.xml", title: "LLM Tracker — OpenAI" },
        { url: "/gemini/rss.xml", title: "LLM Tracker — Gemini" },
      ],
    },
  },
  openGraph: {
    title: "LLM Tracker — what's shipping across Claude, OpenAI & Gemini",
    description:
      "Follow releases, model catalogs, developer tools, and provider status across Claude, OpenAI, and Gemini.",
    url: SITE_URL,
    siteName: "LLM Tracker",
    type: "website",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#111611",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${inter.variable} ${jetbrainsMono.variable} ${playfair.variable} ${playfairItalic.variable}`}
    >
      <body className="flex min-h-dvh flex-col">
        <a className="skip" href="#main-content">Skip to content</a>
        <Header
          contentAvailability={{
            tips: providersWithContent("tips"),
            guides: providersWithContent("guides"),
          }}
        />
        <main id="main-content" tabIndex={-1} className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-5 sm:py-8">
          {children}
        </main>
        <Footer />
      </body>
    </html>
  );
}
