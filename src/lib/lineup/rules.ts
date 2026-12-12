// The three rules that decide what the public site says: what is published,
// what is in a provider's lineup, and which model is its flagship. All three
// are pure functions of documents the provider published; none knows a model,
// a family name or a naming pattern.

import { FIRST_PARTY_KINDS, type Confirmation, type ConfirmationResult, type DetailContext, type DiscoveredModel, type DiscoveryResult, type Evidence, type ExcludedEntry, type ProviderAdapter, type WatchEntry } from "./types";

export const MODEL_ID = /^[a-z0-9][a-z0-9._-]{1,99}$/;

/**
 * PUBLISH RULE. A model ID is publishable only when a first-party source says
 * it exists: the provider's documentation lineup, its model-list API or its
 * official release notes, fetched from a URL on that provider's allowlist.
 * A model page reached only by guessing its URL, an ID found in page source, a
 * third-party catalog and anything unclassified never publish.
 */
export function firstPartyEvidence(evidence: readonly Evidence[], allowed: (url: string) => boolean): Evidence[] {
  return evidence.filter((e) => FIRST_PARTY_KINDS.includes(e.kind) && allowed(e.url));
}
export function publishable(evidence: readonly Evidence[], allowed: (url: string) => boolean): boolean {
  return firstPartyEvidence(evidence, allowed).length > 0;
}

/** The lineup stored by the last successful discovery. */
export interface PreviousLineup { entries: readonly DiscoveredModel[]; flagshipId: string | null }

export interface Lineup {
  /** Published models in the provider's own order. */
  entries: DiscoveredModel[];
  excluded: ExcludedEntry[];
  watch: WatchEntry[];
  flagshipId: string | null;
  /** Published entries carried over from the stored lineup because this run could not confirm them (each has a held entry). */
  carried?: string[];
}

/** Most listed models whose own page one discovery run reads. */
export const MAX_CONFIRMATIONS = 12;
const MAX_RECORDED = 50;

/** The lineup document already states a reason to leave the model out; its page cannot change that. */
export function statedOut(model: Confirmation): boolean {
  return model.lifecycle === "preview" || model.lifecycle === "deprecated" || model.modelClass === "other";
}

/**
 * CONFIRMATION RULE. Being listed is not a statement of availability: lineup
 * sections also carry previews and special-purpose models, often without a
 * label. A listed model is published only when its own official page
 * positively states that it is generally available. A negative statement on
 * the page wins. One in the lineup document excludes a new model, and holds a
 * published one until its own page agrees. Silence is "unknown": never published.
 * The type needs one positive statement (either document) and no negative one.
 */
export function resolveStatus(listed: Confirmation, page: Confirmation): Confirmation {
  const lifecycles = [listed.lifecycle, page.lifecycle], classes = [listed.modelClass, page.modelClass];
  return {
    lifecycle: lifecycles.includes("deprecated") ? "deprecated" : lifecycles.includes("preview") ? "preview" : page.lifecycle === "ga" ? "ga" : "unknown",
    modelClass: classes.includes("other") ? "other" : classes.includes("chat") ? "chat" : "unknown",
  };
}

/**
 * Lifecycle words that providers put in model IDs and names. This is status
 * vocabulary, not a model or family name: an entry that carries one is held
 * for a person to look at, whatever the documents say about it.
 */
const LIFECYCLE_WORDS = new Set(["preview", "beta", "alpha", "experimental", "exp"]);
export function lifecycleWord(model: Pick<DiscoveredModel, "id" | "name">): string | null {
  return `${model.id} ${model.name}`.toLowerCase().split(/[^a-z0-9]+/).find((word) => LIFECYCLE_WORDS.has(word)) ?? null;
}

/**
 * Whose own page discovery reads: every listed model the lineup document does
 * not already rule out, and every model that is published now (so that a
 * negative reading of the lineup document can be checked against the model's
 * own status before it removes anything).
 */
export function needsConfirmation(model: DiscoveredModel, previous: PreviousLineup | null): boolean {
  if (!MODEL_ID.test(model.id)) return false;
  if (previous?.entries.some((m) => m.id === model.id)) return true;
  // A lifecycle word in the ID or name is decided by the page (a stated preview) or held; reading
  // the page lets a preview listed first step aside for its generally available sibling.
  return !statedOut(model) && (!model.undecided || lifecycleWord(model) !== null);
}

/**
 * Published models that left the current-lineup section while the lineup
 * document still files them further down (see `DiscoveryResult.alsoListed`),
 * in their stored order. The provider has not delisted them. Each carries what
 * the lineup document states about it now, not what was stored.
 */
export function stillFiled(result: DiscoveryResult, previous: PreviousLineup | null, allowed: (url: string) => boolean = () => true): DiscoveredModel[] {
  if (!previous || !result.alsoListed?.length) return [];
  // A sighting outside first-party sources is not a listing.
  const listed = new Set(result.models.filter((m) => publishable(m.evidence, allowed)).map((m) => m.id));
  const byId = new Map(result.alsoListed.map((a) => [a.id, a])), byUrl = new Map(result.alsoListed.map((a) => [a.url, a]));
  return previous.entries.flatMap((m) => {
    const filed = listed.has(m.id) ? undefined : byId.get(m.id) ?? byUrl.get(m.url);
    if (!filed) return [];
    const current: DiscoveredModel = { ...m, lifecycle: filed.lifecycle ?? "unknown", modelClass: filed.modelClass ?? m.modelClass };
    if (filed.undecided) current.undecided = filed.undecided; else delete current.undecided;
    return [current];
  });
}

/** Ask each such model's own page, in the provider's order. A page that cannot be read is an error for that model only. */
export function confirmModels(adapter: Pick<ProviderAdapter, "confirm">, result: DiscoveryResult, doc: DetailContext["doc"], previous: PreviousLineup | null = null): Map<string, ConfirmationResult> {
  const confirmed = new Map<string, ConfirmationResult>();
  for (const model of [...[...result.models].sort((a, b) => a.position - b.position), ...stillFiled(result, previous)]) {
    if (confirmed.has(model.id) || !needsConfirmation(model, previous)) continue;
    if (confirmed.size >= MAX_CONFIRMATIONS) break;
    try { confirmed.set(model.id, adapter.confirm({ model, doc })); }
    catch (error) { confirmed.set(model.id, { error: (error instanceof Error ? error.message : String(error)).replace(/\s+/g, " ").slice(0, 200) }); }
  }
  return confirmed;
}

/**
 * LINEUP RULE. The lineup is every model that
 *   1. the provider lists in the current-lineup section of its official models
 *      page (the adapter reads that section and nothing else into `models`),
 *   2. has publishable first-party evidence and an allowlisted official page,
 *   3. is stated to be generally available by its own official page, with no
 *      document marking it preview or deprecated (the confirmation rule), and
 *   4. the provider states is a general text model (not an image, audio,
 *      realtime, embedding, moderation or other special-purpose entry),
 * in the provider's own order. Everything else is recorded with the reason it
 * was left out, and is not shown. An entry left out because the documents do
 * not say enough is `held`: it is reported until a person resolves it, because
 * the provider may have listed a real model in words this code cannot read. A
 * held model that an earlier run confirmed stays published meanwhile.
 *
 * FLAGSHIP RULE. The flagship is the first model of that lineup: the model the
 * provider itself puts first among its current generally available text models.
 * No list of names decides it, and release dates or "latest" badges do not
 * override the provider's order (providers mark several models "latest", and a
 * lower tier is often released after the top one). It changes only when the
 * provider lists a new model above it or stops listing it (demotion guard), and
 * never while an entry listed at or above the new flagship is held (flagship guard).
 */
export function buildLineup(result: DiscoveryResult, allowed: (url: string) => boolean, confirmed: ReadonlyMap<string, ConfirmationResult>, previous: PreviousLineup | null = null): Lineup {
  const entries: DiscoveredModel[] = [], excluded: ExcludedEntry[] = [], watch: WatchEntry[] = [];
  const earlier = new Map((previous?.entries ?? []).map((m) => [m.id, m]));
  const seen = new Set<string>(), carried = new Set<string>();
  for (const model of [...result.models].sort((a, b) => a.position - b.position)) {
    const id = model.id.slice(0, 100), name = model.name.trim().slice(0, 120) || id;
    const stated = (reason: string) => excluded.push({ id, name, reason, held: false, position: model.position });
    // UNDECIDED IS LOUD AND CHANGES NOTHING. A model the documents do not settle is held. If it
    // was confirmed and published before, it stays published exactly as it was: only a
    // statement by the provider removes a model, never a sentence this code could not read.
    const hold = (reason: string) => {
      const before = earlier.get(model.id);
      if (before) { entries.push({ ...before, position: model.position }); carried.add(before.id); }
      excluded.push({ id, name, reason, held: true, position: model.position, ...(before ? { shown: true as const } : {}) });
    };
    // Not listed first-party at all: a sighting, never loud, never published.
    if (!publishable(model.evidence, allowed)) { watch.push({ id, name: model.name.slice(0, 120) || null, evidence: model.evidence, reason: "No first-party source lists this model" }); continue; }
    if (seen.has(model.id)) continue;
    seen.add(model.id);
    // Listed by the provider but unreadable: held, because it may be a real new model.
    if (!MODEL_ID.test(model.id) || !model.name.trim()) { hold("Listed by the provider, but its ID or name could not be read"); continue; }
    if (!allowed(model.url)) { hold("Listed by the provider, but its page is not one of the official pages this site reads"); continue; }
    const page = confirmed.get(model.id);
    const pageSays = page && !("error" in page) ? page : null;
    if (statedOut(model)) {
      const reason = model.modelClass === "other" ? "Not a general text model" : `Provider marks it ${model.lifecycle}`;
      // REMOVAL NEEDS THE MODEL'S OWN STATUS. A published model leaves the lineup only when the
      // provider stops listing it or its own page says so. A negative read from the lineup
      // document alone (a note, a label, a callout that may be about something else) holds it.
      if (earlier.has(model.id) && !(pageSays && statedOut(pageSays))) hold(`The lineup document now reads as "${reason}", but the model's own page ${pageSays ? "does not say so" : "could not be read in this run"}`);
      else stated(reason);
      continue;
    }
    // A lifecycle word in the ID or name is never published on the page's say-so, but the
    // page can agree with it: then the model is a stated preview, not an unknown.
    const word = lifecycleWord(model);
    if (word) {
      if (pageSays && statedOut(pageSays)) stated(pageSays.modelClass === "other" ? "Not a general text model" : `Provider marks it ${pageSays.lifecycle}`);
      else hold(`Its ID or name carries the lifecycle word "${word}"`);
      continue;
    }
    if (model.undecided) { hold(`Its lineup entry says something this site cannot classify: ${model.undecided}`.slice(0, 300)); continue; }
    if (!page) { hold("Its own page was not read"); continue; }
    if ("error" in page) { hold(`Its own page could not confirm it: ${page.error}`); continue; }
    const status = resolveStatus(model, page);
    // A stated reason comes first: a model the provider says is not a text model is not waiting on anything.
    if (status.modelClass === "other") { stated("Not a general text model"); continue; }
    if (status.lifecycle === "preview" || status.lifecycle === "deprecated") { stated(`Provider marks it ${status.lifecycle}`); continue; }
    if (status.lifecycle !== "ga") { hold("Its own page does not state that it is generally available"); continue; }
    if (status.modelClass !== "chat") { hold("Model type not stated by the provider"); continue; }
    entries.push({ ...model, ...status });
  }
  // An entry of the lineup section that the adapter could not turn into a model at all
  // (reported with lineup evidence) is held for the same reason. Without a position it
  // counts as listed first.
  for (const w of result.watch) {
    if (!publishable(w.evidence, allowed)) { watch.push(w); continue; }
    // If it is a published model whose entry became unreadable, that model stays shown, in the
    // place it had: where the unreadable text sits (a sentence above the list, say) is not the
    // provider's order, and must never move an old model above the listed ones.
    const known = [...earlier.values()].find((m) => m.id === w.id || (w.url !== undefined && m.url === w.url) || (w.name !== null && m.name === w.name));
    if (known && seen.has(known.id)) continue; // the same model is also listed readably: nothing is undecided
    if (known) { seen.add(known.id); entries.push(known); carried.add(known.id); }
    excluded.push({ id: (known?.id ?? w.id).slice(0, 100), name: (known?.name ?? w.name ?? w.id).slice(0, 120), reason: `Listed by the provider, but unreadable: ${w.reason}`.slice(0, 300), held: true, position: known ? known.position : w.position ?? -1, ...(known ? { shown: true as const } : {}) });
  }
  // REMOVAL NEEDS DELISTING OR THE MODEL'S OWN STATUS, for a page ordered by generation too. A
  // published model that left the current-lineup section but that the document still files
  // further down stays, after the current entries and in its stored order, while its own page
  // still confirms it. Its own page removes it; an unreadable page holds it, still shown.
  const base = Math.max(-1, ...result.models.map((m) => m.position), ...entries.map((m) => m.position)) + 1;
  stillFiled(result, previous, allowed).filter((m) => !seen.has(m.id)).forEach((m, index) => {
    seen.add(m.id);
    const id = m.id.slice(0, 100), name = m.name.trim().slice(0, 120) || id, position = base + index;
    const page = confirmed.get(m.id);
    const pageSays = page && !("error" in page) ? page : null;
    const keep = (reason: string) => { entries.push({ ...earlier.get(m.id)!, position }); carried.add(m.id); excluded.push({ id, name, reason, held: true, position, shown: true }); };
    // The same removal rule as in the current section: what the document says there about the
    // model (a deprecated or shut-down marker) removes it once its own page agrees, and holds it until then.
    if (statedOut(m)) {
      const reason = m.modelClass === "other" ? "Not a general text model" : `Provider marks it ${m.lifecycle}`;
      if (pageSays && statedOut(pageSays)) excluded.push({ id, name, reason, held: false, position });
      else keep(`The lineup document now reads as "${reason}", but the model's own page ${pageSays ? "does not say so" : "could not be read in this run"}`);
      return;
    }
    // Wording about it there that is not a reviewed value never removes it and never passes quietly.
    if (m.undecided) { keep(`Its entry in an older section says something this site cannot classify: ${m.undecided}`.slice(0, 300)); return; }
    const status = pageSays ? resolveStatus(m, pageSays) : null;
    if (status?.modelClass === "other") excluded.push({ id, name, reason: "Not a general text model", held: false, position });
    else if (status?.lifecycle === "preview" || status?.lifecycle === "deprecated") excluded.push({ id, name, reason: `Provider marks it ${status.lifecycle}`, held: false, position });
    else if (status?.lifecycle === "ga" && status.modelClass === "chat") entries.push({ ...earlier.get(m.id)!, position });
    else keep("Filed in an older section of the lineup document, and its own page could not confirm it in this run");
  });
  // The provider's order; at the same place, a model confirmed in this run comes before a carried one.
  entries.sort((a, b) => a.position - b.position || Number(carried.has(a.id)) - Number(carried.has(b.id)));
  // DEMOTION GUARD. A flagship is replaced by a model the provider newly lists, or when the
  // provider stops listing it. A reading that says "the flagship is out" while the provider
  // still lists it first, and that would hand the flagship to a model that was already in the
  // lineup below it, is far more often a misread statement about something else than a real
  // event: providers retire a top model after its successor exists. Such a reading is held
  // and the flagship stays, loudly, until the provider delists it or lists a newer model.
  const flagship = previous?.flagshipId ? earlier.get(previous.flagshipId) : undefined;
  const next = entries[0];
  if (flagship && next && next.id !== flagship.id && earlier.has(next.id)) {
    const out = excluded.find((e) => e.id === flagship.id && !e.held && e.position <= next.position);
    if (out) {
      out.held = true; out.shown = true;
      out.reason = `The documents now read as "${out.reason}" for the flagship, which the provider still lists first; a flagship is replaced only by a newly listed model or when the provider stops listing it`.slice(0, 300);
      entries.unshift({ ...flagship, position: out.position });
      carried.add(flagship.id);
    }
  }
  // A watch entry never shadows a published model, and is never published.
  const published = new Set(entries.map((m) => m.id));
  // Held entries are never the ones cut by the cap: they are what health and the guards count.
  const kept = new Set([...excluded.filter((e) => e.held), ...excluded.filter((e) => !e.held)].slice(0, MAX_RECORDED));
  return { entries, excluded: excluded.filter((e) => kept.has(e)), watch: watch.filter((w) => !published.has(w.id)).slice(0, MAX_RECORDED), flagshipId: entries[0]?.id ?? null, carried: [...carried] };
}

/** Held entries, for health and the run result: listed models that could not be decided. */
export function heldEntries(lineup: Pick<Lineup, "excluded">): ExcludedEntry[] { return lineup.excluded.filter((e) => e.held); }

/**
 * A discovery result replaces the stored lineup only when it is usable. An
 * empty lineup means the document changed shape, not that the provider has no
 * models: the previous lineup stays and the run is an error.
 */
export function assertUsableLineup(lineup: Lineup, previous: PreviousLineup | null = null): void {
  if (!lineup.entries.length) throw new Error("Lineup document lists no generally available text model");
  if (lineup.entries.length > 40) throw new Error("Lineup document lists an implausible number of models");
  // FLAGSHIP GUARD. The flagship changes only on a clean reading, only to a model this run
  // confirmed, and only to a newly listed model unless the stored flagship is gone. While an unknown entry listed at or above the would-be flagship is undecided
  // (it may be the provider's new top model), or the would-be flagship is itself only carried
  // over from the stored lineup, the stored lineup stays. A held entry for a model that is
  // already published is not an unknown: it does not block a new model from taking over.
  const first = lineup.entries[0];
  if (previous?.flagshipId && first.id !== previous.flagshipId) {
    if (lineup.carried?.includes(first.id)) throw new Error(`Flagship would change to ${first.id}, which this run could not confirm`);
    // While the stored flagship is still in the lineup (confirmed, or carried and undecided), only a
    // newly listed model takes over. A model that was already in the lineup takes over only when
    // the stored flagship is gone: delisted, or ruled out by its own page.
    if (previous.entries.some((m) => m.id === first.id) && lineup.entries.some((m) => m.id === previous.flagshipId)) throw new Error(`Flagship would change to ${first.id}, which was already in the lineup, while the stored flagship ${previous.flagshipId} is still listed${lineup.carried?.includes(previous.flagshipId) ? " and undecided" : ""}`);
    const above = heldEntries(lineup).filter((e) => !e.shown && e.position <= first.position);
    if (above.length) throw new Error(`Flagship would change to ${first.id} while ${above[0].id} is listed above it and undecided: ${above[0].reason}`.slice(0, 400));
  }
}
