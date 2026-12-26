// Match a publisher's model label to a tracked model, exactly or not at all.
//
// Publishers spell the same model differently (`gpt-6.2-astra`,
// `gpt-6-2-astra`, "GPT-6.2 Astra"), so labels are compared on their letters
// and digits only. That is the whole of the leniency: there is no prefix,
// fuzzy or version-family matching, so "GPT-6 Astra" can never be read as
// GPT-6.2 Astra, and a label that could mean two tracked models means neither.

import type { Provider } from "@/lib/providers";

export const canonicalModelKey = (label: string): string => label.toLowerCase().replace(/[^a-z0-9]+/g, "");

export interface TrackedModel {
  id: string;
  name: string;
  provider?: Provider;
  /** Other IDs the provider gave the same model. */
  aliases?: readonly string[];
  /** The day it came out, or the month when the lab published no day. Left out when nobody recorded one. */
  on?: string | null;
}

export function modelMatcher(tracked: readonly TrackedModel[]): (label: string) => string | null {
  const byKey = new Map<string, string | null>();
  const claim = (key: string, id: string) => {
    if (!key) return;
    const held = byKey.get(key);
    if (held === undefined) byKey.set(key, id);
    else if (held !== id) byKey.set(key, null); // two tracked models share this spelling: ambiguous
  };
  // IDs first: a display name may never take a key that another model's ID owns.
  for (const model of tracked) claim(canonicalModelKey(model.id), model.id);
  for (const model of tracked) {
    const key = canonicalModelKey(model.name);
    if (!byKey.has(key)) claim(key, model.id);
    else if (byKey.get(key) !== model.id && !tracked.some((other) => canonicalModelKey(other.id) === key)) byKey.set(key, null);
  }
  // Other official IDs last. They only add spellings nothing else uses, so they never take or blur one.
  const taken = new Set(byKey.keys());
  for (const model of tracked) for (const alias of model.aliases ?? []) if (!taken.has(canonicalModelKey(alias))) claim(canonicalModelKey(alias), model.id);
  return (label) => byKey.get(canonicalModelKey(label)) ?? null;
}

// The Epoch Capabilities Index gives a model's name and day, not the ID that was measured, and the versions of a model
// share its name. There the day has to agree too. Every other feed states the ID the tester ran, which says the version by
// itself; the day beside it is often another one (the first preview at Epoch, a later day at ARC Prize) and decides nothing.

/** "GPT-4 (Mar 2023)": the versions of one model are told apart by month. */
const DATED = / \((?:[A-Z][a-z]+\.? )?\d{4}\)$/;
/** "Nano Banana Pro (gemini-3-pro-image)": our list adds the ID where two models share a name. */
const WITH_ID = / \([a-z0-9][a-z0-9.-]+\)$/;
/** The index often has the day of the announcement and we the day in the API. The versions of one model lie further apart than this. */
const DAYS_APART = 3, DAY = 86_400_000;
const LAB: Record<Provider, RegExp> = { claude: /\bAnthropic\b/, openai: /\bOpenAI\b/, gemini: /\bGoogle\b/ };
type IndexResult = { model: string; organization: string; released: string | null };

export const isFromLab = (provider: Provider, { organization }: Pick<IndexResult, "organization">) => LAB[provider].test(organization);

export const plainName = ({ name }: Pick<TrackedModel, "name">) => name.replace(WITH_ID, "");
const key = (label: string) => canonicalModelKey(label.replace(DATED, ""));

const hasId = (model: TrackedModel, label: string) => canonicalModelKey(model.id) === key(label);
const hasName = (model: TrackedModel, label: string) => key(plainName(model)) === key(label);

/** Whether a result of that day is about this very release: the day is the same or in the ID. */
const isRelease = ({ id, on }: TrackedModel, released: string) => !!on
  && (id.endsWith(`-${released.replaceAll("-", "")}`) || (on.length === 7 ? released.startsWith(on) : Math.abs(Date.parse(released) - Date.parse(on)) <= DAYS_APART * DAY));

/** The release a single result is about, and whether its day said so. */
function releaseOf<M extends TrackedModel>(models: readonly M[], result: IndexResult): { model: M; byDay: boolean } | null {
  const own = models.filter((model) => !model.provider || isFromLab(model.provider, result)), named = own.filter((model) => hasId(model, result.model) || hasName(model, result.model));
  if (result.released) {
    // A name that is the ID of one model means no other.
    const exact = named.filter((model) => hasId(model, result.model)), meant = exact.length ? exact : named, fitting = meant.filter((model) => isRelease(model, result.released!));
    if (fitting.length === 1 && meant.every((model) => model.on)) return { model: fitting[0], byDay: true };
  }
  // Without one of the two days only the name is left, and it has to be the name of a single model and of no version.
  return named.length === 1 && !(result.released && named[0].on) && !DATED.test(result.model) ? { model: named[0], byDay: false } : null;
}

/**
 * For each result of the index the one release it is certainly about, else null. `models` holds every model that may be
 * meant (`releasable`), also those that are planned, only announced or without a day: without them their score would go
 * to a preview of the same name.
 */
export function indexReleases<M extends TrackedModel>(models: readonly M[], results: readonly IndexResult[]): (M | null)[] {
  const claims = results.map((result) => releaseOf(models, result));
  // Two results for one release: one of them is about another version, and nothing says which. A day says more than a name.
  return claims.map((claim) => (claim && claims.filter((other) => other?.model === claim.model && (other.byDay || !claim.byDay)).length === 1 ? claim.model : null));
}

/** Whether a label carries the ID or the name of this model, whatever stands behind it in brackets: "GPT-Ada (preview)". */
export function carriesName({ id, name }: TrackedModel, label: string): boolean {
  const bare = (text: string) => canonicalModelKey(text.replace(/(?<=\S)\s*[([{].*$/, ""));
  return [id, name].some((own) => bare(own) === bare(label));
}
