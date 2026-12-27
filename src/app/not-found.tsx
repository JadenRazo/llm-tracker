// Root not-found boundary. Required so `notFound()` (unknown `/[provider]`
// segments, missing or cross-provider guide/tip slugs) renders with a real
// 404 status instead of falling back to Next's default 200-status shell.

import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { sharedAs } from "@/lib/sharing";

const title = "Page not found", description = "There is no page at this address on LLM Tracker.";
// One page serves every wrong address, so a shared one leads to the home page.
export const metadata: Metadata = { title, description, openGraph: sharedAs({ title, description, url: "/" }) };

const PLACES = [
  { href: "/", name: "Latest updates", about: "What Claude, OpenAI and Gemini shipped" },
  { href: "/compare", name: "Compare models", about: "Price, limits and test results side by side" },
  { href: "/history", name: "Every model by date", about: "All models on record of the three labs, newest first" },
  { href: "/claude", name: "Claude Code", about: "Commands, releases and guides" },
  { href: "/openai", name: "Codex", about: "Commands, releases and guides" },
  { href: "/gemini", name: "Gemini CLI", about: "Commands, releases and guides" },
];

export default function NotFound() {
  return (
    <div className="lost">
      <header className="page-head">
        <h1>Page not found</h1>
        <p>This page does not exist, or it has moved. One of these may be what you were after.</p>
      </header>
      <ul>
        {PLACES.map(({ href, name, about }) => (
          <li key={href}><Link href={href} prefetch={false}><strong>{name}</strong><span>{about}</span><ArrowRight size={18} aria-hidden /></Link></li>
        ))}
      </ul>
    </div>
  );
}
