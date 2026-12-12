// Deploy gate for the model lineups.
//   node scripts/assert-lineup-status.mjs <lineup-status.json>
//
// Requires, for every provider, what the new web build needs to render: a
// stored lineup with at least one model, a flagship in that lineup, and at
// least one successful discovery. Everything that depends on a provider's
// documentation today does not fail a release, because a provider's wording
// change must not block deploys (including the deploy that fixes it): a
// discovery that is failing or older than 30 minutes, field-level errors and
// held entries are printed as warnings. /api/health reports them, and the
// source alert opens an issue when they last.
//
// One exception: a provider's first stored lineup (`firstDiscovery`) with a
// held entry listed above its flagship fails. No earlier lineup guarded that
// flagship, so the model the provider puts first may be the held one.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const LINEUP_PROVIDERS = ["claude", "gemini", "openai"];
const MAX_DISCOVERY_AGE_MS = 30 * 60_000;
// Held entries carry text from fetched documents: printable, bounded.
const text = (value, max) => String(value ?? "").replace(/[\p{Cc}\p{Cf}]/gu, " ").slice(0, max);
// Without a usable position an entry counts as listed first.
const listedAt = (position) => (typeof position === "number" && Number.isFinite(position) ? position : -1);

/** Throws when the release must stop; returns the warnings to print. */
export function assertLineupStatus(value, now = Date.now()) {
  const status = value?.lineup ?? value;
  assert.ok(Array.isArray(status?.providers), "Lineup status has no providers");
  assert.deepEqual(status.providers.map((p) => p.provider).sort(), LINEUP_PROVIDERS, "Every provider needs a lineup");
  const warnings = [];
  for (const p of status.providers) {
    assert.ok(Array.isArray(p.models) && p.models.length > 0, `${p.provider}: no stored lineup`);
    assert.ok(p.flagshipId && p.models.some((m) => m.id === p.flagshipId), `${p.provider}: no flagship in the stored lineup`);
    const age = now - Date.parse(p.discoveredAt);
    assert.ok(Number.isFinite(age) && age >= -60_000, `${p.provider}: no successful discovery recorded`);
    if (age >= MAX_DISCOVERY_AGE_MS) warnings.push(`${p.provider}: no successful discovery in the last 30 minutes (last one ${Math.round(age / 60_000)} minutes ago); the stored lineup is shown`);
    for (const e of Array.isArray(p.held) ? p.held : []) {
      const shown = e?.shown === true ? " (still shown)" : "";
      // At or before the flagship's place (an unreadable entry can share it), except the flagship's own held-and-shown entry.
      const isAbove = Number.isFinite(p.flagshipPosition) && listedAt(e?.position) <= p.flagshipPosition && !(e?.shown === true && e?.id === p.flagshipId);
      const held = `${text(e?.id, 100)}: ${text(e?.reason, 300)}`;
      assert.ok(!(isAbove && p.firstDiscovery === true), `${p.provider}: first stored lineup holds ${held}, listed above the flagship ${text(p.flagshipId, 100)}; the flagship cannot be trusted until it is resolved`);
      warnings.push(`${p.provider} holds ${held}${shown}${isAbove ? " (listed above the flagship)" : ""}`);
    }
    if (p.discoveryError) warnings.push(`${p.provider}: latest discovery attempt failed: ${p.discoveryError}`);
    for (const m of p.models) for (const e of m.errors ?? []) warnings.push(`${p.provider} ${m.id} ${e.field}: ${e.error}`);
    for (const m of p.models) {
      const pending = Object.entries(m.fields ?? {}).filter(([, d]) => d === "pending").map(([f]) => f);
      if (pending.length && !(m.errors ?? []).length) warnings.push(`${p.provider} ${m.id}: not yet enriched (${pending.join(", ")} pending)`);
    }
  }
  return warnings;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const warnings = assertLineupStatus(JSON.parse(readFileSync(process.argv[2], "utf8")));
  // Workflow-command escaping, so document text cannot end the annotation or start another command.
  for (const w of warnings) console.log(`::warning::${w.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A")}`);
  console.log(`Every provider has a stored lineup with a flagship (${warnings.length} warning(s)).`);
}
