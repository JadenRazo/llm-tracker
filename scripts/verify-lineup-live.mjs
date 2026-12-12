// After a deploy: does the live homepage mark each provider's stored flagship?
//   node scripts/verify-lineup-live.mjs <site-url>
//
// The lineup gate reads the database through the poller; this reads what the
// public site serves, so a web build that cannot read the lineup tables, or
// renders another model as the flagship, fails the release. It reads each
// provider's flagship from /api/health and requires, on the homepage, one tag
// carrying both data-model-id="<flagship>" and data-flagship="true". Retries
// for up to 3 minutes while the new build and the CDN settle.

import { pathToFileURL } from "node:url";

const MODEL_ID = /^[a-z0-9][a-z0-9._-]{1,99}$/;
const PROVIDERS = ["claude", "openai", "gemini"];
const escape = (value) => value.replace(/[.*+?^${}()|[\]\\-]/g, "\\$&");

/** True when one start tag in `html` carries both attributes. Scans tags with indexOf: linear in the page size. */
export function flagshipMarked(html, id) {
  if (typeof id !== "string" || !MODEL_ID.test(id)) throw new Error(`Flagship ID is not a model ID: ${JSON.stringify(String(id).slice(0, 120))}`);
  const idAttribute = new RegExp(`\\sdata-model-id="${escape(id)}"(?=[\\s/>])`), flagshipAttribute = /\sdata-flagship="true"(?=[\s/>])/;
  for (let start = html.indexOf("<"); start !== -1; start = html.indexOf("<", start + 1)) {
    const end = html.indexOf(">", start);
    if (end === -1) return false;
    const tag = html.slice(start, end + 1);
    if (/^<[a-zA-Z]/.test(tag) && idAttribute.test(tag) && flagshipAttribute.test(tag)) return true;
    start = end;
  }
  return false;
}

/** Problems with the live site, one per provider; empty when every flagship is marked. */
export async function liveProblems(site, fetcher = fetch, stamp = Date.now()) {
  const get = async (path) => {
    const response = await fetcher(`${site}${path}${path.includes("?") ? "&" : "?"}lineup-check=${stamp}`, { headers: { "Cache-Control": "no-cache" }, redirect: "manual", signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error(`${path} returned HTTP ${response.status}`);
    return response.text();
  };
  let providers;
  try { providers = JSON.parse(await get("/api/health"))?.lineup?.providers; } catch (error) { return [`health: ${error.message}`]; }
  if (!Array.isArray(providers)) return ["health: no lineup in /api/health"];
  let html;
  try { html = await get("/"); } catch (error) { return [`homepage: ${error.message}`]; }
  return PROVIDERS.flatMap((provider) => {
    const flagshipId = providers.find((p) => p?.provider === provider)?.flagshipId;
    if (!flagshipId) return [`${provider}: /api/health reports no flagship`];
    try {
      return flagshipMarked(html, flagshipId) ? [] : [`${provider}: the homepage does not mark flagship ${flagshipId} (data-model-id with data-flagship="true")`];
    } catch (error) { return [`${provider}: ${error.message}`]; }
  });
}

async function main() {
  const site = (process.argv[2] ?? "").replace(/\/+$/, "");
  if (!/^https:\/\/[^/?#]+$/.test(site)) { console.error("usage: verify-lineup-live.mjs <https://site>"); process.exit(2); }
  const deadline = Date.now() + 3 * 60_000;
  let problems = await liveProblems(site);
  while (problems.length && Date.now() < deadline) {
    console.log(`Waiting for the live site: ${problems.join("; ")}`);
    await new Promise((resolve) => setTimeout(resolve, 15_000));
    problems = await liveProblems(site);
  }
  if (problems.length) {
    for (const problem of problems) console.error(`::error::Live lineup check failed for ${problem}`);
    process.exit(1);
  }
  console.log("The live homepage marks every provider's stored flagship.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch((error) => { console.error(`::error::Live lineup check failed: ${error.message}`); process.exit(1); });
