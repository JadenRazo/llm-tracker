// GET /rss.xml — the cross-provider feed.

import { feedResponse } from "@/lib/rss";

export const runtime = "nodejs";
// Rendered per request against the live DB, like every other data surface here.
// The CDN caches it via the Cache-Control of `feedResponse` (see next.config.ts for the
// reasoning behind short, explicit windows).
export const dynamic = "force-dynamic";

export const GET = (): Promise<Response> => feedResponse();
