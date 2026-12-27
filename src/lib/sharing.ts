import type { Metadata } from "next";

export const SITE_NAME = "LLM Tracker";
export const SHARE_ALT = "LLM Tracker: watch the frontier grow. Models from Claude, OpenAI and Gemini, by the day they came out.";
export const SHARE_SIZE = { width: 1200, height: 630 };

/**
 * What a shared link says, for a page that has to name its own address. All others get theirs from the layout: their own
 * title and description, and the picture. Next.js replaces the whole group, so what is not repeated here is gone.
 */
export const sharedAs = (page: { title: string; description: string; url: string }): NonNullable<Metadata["openGraph"]> => ({ siteName: SITE_NAME, type: "website", images: [{ url: "/opengraph-image", ...SHARE_SIZE, alt: SHARE_ALT }], ...page });
