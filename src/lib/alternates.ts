import type { Metadata } from "next";

/** A page that names its own address repeats the feeds as well: Next.js replaces the whole group, not the one entry. */
export const alternates = (canonical: string): NonNullable<Metadata["alternates"]> => ({
  canonical,
  types: {
    "application/rss+xml": [
      { url: "/rss.xml", title: "LLM Tracker: all providers" },
      { url: "/claude/rss.xml", title: "LLM Tracker: Claude" },
      { url: "/openai/rss.xml", title: "LLM Tracker: OpenAI" },
      { url: "/gemini/rss.xml", title: "LLM Tracker: Gemini" },
    ],
  },
});
