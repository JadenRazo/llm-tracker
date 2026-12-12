import assert from "node:assert/strict";
import { test } from "node:test";
import { buildLineup, assertUsableLineup, confirmModels, heldEntries, publishable, resolveStatus } from "@/lib/lineup/rules";
import { enrichFields, fieldDisplay } from "@/lib/lineup/merge";
import type { Confirmation, ConfirmationResult, DiscoveredModel, Evidence, EvidenceKind, ProfileFields, ProviderAdapter } from "@/lib/lineup/types";

// Invented provider, hosts and models: the rules must not depend on any real name.
const allowed = (url: string) => url.startsWith("https://docs.example-lab.test/");
const seen = "2026-12-12T00:00:00.000Z";
const evidence = (kind: EvidenceKind, url = "https://docs.example-lab.test/models"): Evidence => ({ kind, url, seenAt: seen });
const model = (id: string, position: number, over: Partial<DiscoveredModel> = {}): DiscoveredModel => ({ id, name: id.toUpperCase(), tagline: null, url: `https://docs.example-lab.test/models/${id}`, position, lifecycle: "ga", modelClass: "chat", releasedOn: null, evidence: [evidence("docs-lineup")], ...over });

const GA: Confirmation = { lifecycle: "ga", modelClass: "chat" };
/** Every listed model's own page states it is generally available and a text model, unless overridden. */
const pages = (models: DiscoveredModel[], over: Record<string, ConfirmationResult> = {}) => new Map<string, ConfirmationResult>(models.map((m) => [m.id, over[m.id] ?? GA]));
const lineupOf = (models: DiscoveredModel[], over: Record<string, ConfirmationResult> = {}, watch: Parameters<typeof buildLineup>[0]["watch"] = []) => buildLineup({ models, watch }, allowed, pages(models, over));

test("publish rule: only first-party evidence on an official host publishes", () => {
  for (const kind of ["docs-lineup", "release-notes", "model-list-api"] as const) assert.equal(publishable([evidence(kind)], allowed), true, kind);
  for (const kind of ["third-party-catalog", "page-source", "docs-model-page", "other"] as const) assert.equal(publishable([evidence(kind)], allowed), false, kind);
  assert.equal(publishable([evidence("docs-lineup", "https://mirror.example.test/models")], allowed), false, "first-party kind from an unofficial host");
  assert.equal(publishable([], allowed), false);
  assert.equal(publishable([evidence("third-party-catalog"), evidence("page-source"), evidence("release-notes")], allowed), true, "one first-party sighting is enough");
});

test("a leaked ID seen only outside first-party sources is watched, never published", () => {
  const lineup = lineupOf([
    model("zeta-9-quasar", 0, { evidence: [evidence("page-source"), evidence("third-party-catalog", "https://catalog.example.test/models")] }),
    model("zeta-8-pulsar", 1),
  ]);
  assert.deepEqual(lineup.entries.map((m) => m.id), ["zeta-8-pulsar"]);
  assert.equal(lineup.flagshipId, "zeta-8-pulsar");
  assert.deepEqual(lineup.watch.map((w) => [w.id, w.reason]), [["zeta-9-quasar", "No first-party source lists this model"]]);
  // The same ID becomes publishable the moment a first-party document lists it.
  const listed = lineupOf([model("zeta-9-quasar", 0), model("zeta-8-pulsar", 1)], {}, [{ id: "zeta-9-quasar", name: null, evidence: [evidence("page-source")], reason: "seen in page source" }]);
  assert.deepEqual(listed.entries.map((m) => m.id), ["zeta-9-quasar", "zeta-8-pulsar"]);
  assert.deepEqual(listed.watch, []);
});

test("lineup and flagship follow the provider's order and labels, not names", () => {
  const lineup = lineupOf([
    model("omega-3-lite", 3), model("omega-3-preview", 1, { lifecycle: "preview" }), model("omega-3-max", 0, { lifecycle: "deprecated" }),
    model("omega-3-voice", 2, { modelClass: "other" }), model("omega-3-core", 4), model("omega-3-lite", 5), model("omega-3-mystery", 6, { lifecycle: "unknown" }),
    model("omega-3-offsite", 7, { url: "https://elsewhere.example.test/omega-3-offsite" }), model("Bad ID!", 8),
  ], { "omega-3-mystery": { lifecycle: "unknown", modelClass: "chat" } });
  assert.deepEqual(lineup.entries.map((m) => m.id), ["omega-3-lite", "omega-3-core"]);
  assert.equal(lineup.flagshipId, "omega-3-lite", "first generally available text model in the provider's order");
  assert.deepEqual(lineup.excluded.map((e) => e.id).sort(), ["Bad ID!", "omega-3-max", "omega-3-mystery", "omega-3-offsite", "omega-3-preview", "omega-3-voice"]);
  assert.deepEqual(lineup.watch, [], "everything the provider lists is either shown, excluded with its stated reason, or held");
  assert.deepEqual(heldEntries(lineup).map((e) => e.id).sort(), ["Bad ID!", "omega-3-mystery", "omega-3-offsite"], "what nobody could decide or read is held; stated exclusions are quiet");
  const special = buildLineup({ models: [model("omega-3-speech", 0, { lifecycle: "unknown", modelClass: "other" }), model("omega-3-core", 1)], watch: [] }, allowed, pages([model("omega-3-core", 1)]));
  assert.deepEqual(special.excluded.map((e) => [e.id, e.reason, e.held]), [["omega-3-speech", "Not a general text model", false]], "a stated type is a reason, not a held entry, even when availability is unstated");
  assert.throws(() => assertUsableLineup(lineupOf([model("omega-3-preview", 0, { lifecycle: "preview" })])), /no generally available text model/);
});

test("confirmation rule: a listed model is published only when its own page states it is generally available", () => {
  const listedOnly = { lifecycle: "unknown", modelClass: "unknown" } as const;
  const models = [model("nova-1", 0, listedOnly), model("nova-2", 1, listedOnly), model("nova-3", 2, listedOnly), model("nova-4", 3, listedOnly), model("nova-5", 4, { lifecycle: "ga", modelClass: "chat" }), model("nova-6", 5, listedOnly)];
  const lineup = buildLineup({ models, watch: [] }, allowed, new Map<string, ConfirmationResult>([
    ["nova-1", { lifecycle: "preview", modelClass: "chat" }], // its page says preview: listed first, still not the flagship
    ["nova-2", { lifecycle: "unknown", modelClass: "chat" }], // its page is silent: silence is not availability
    ["nova-3", { error: "Model page is for another model" }],
    ["nova-4", GA],
    // nova-5: the lineup document calls it generally available, but its page was never read
    ["nova-6", { lifecycle: "ga", modelClass: "other" }],
  ]));
  assert.deepEqual(lineup.entries.map((m) => [m.id, m.lifecycle, m.modelClass]), [["nova-4", "ga", "chat"]]);
  assert.equal(lineup.flagshipId, "nova-4");
  assert.deepEqual(lineup.excluded.map((e) => [e.id, e.held, e.position]), [["nova-1", false, 0], ["nova-2", true, 1], ["nova-3", true, 2], ["nova-5", true, 4], ["nova-6", false, 5]]);
  assert.match(lineup.excluded[2].reason, /could not confirm it: Model page is for another model/);
  // A negative statement in either document wins; a positive one must come from the page.
  assert.deepEqual(resolveStatus({ lifecycle: "deprecated", modelClass: "chat" }, GA), { lifecycle: "deprecated", modelClass: "chat" });
  assert.deepEqual(resolveStatus({ lifecycle: "ga", modelClass: "chat" }, { lifecycle: "unknown", modelClass: "unknown" }), { lifecycle: "unknown", modelClass: "chat" });
  assert.deepEqual(resolveStatus({ lifecycle: "unknown", modelClass: "other" }, GA), { lifecycle: "ga", modelClass: "other" });
  // Pages are asked in the provider's order; one that throws fails only its model; stated exclusions are not asked.
  const asked: string[] = [];
  const confirmed = confirmModels({ confirm: ({ model: m }) => { asked.push(m.id); if (m.id === "nova-2") throw new Error("Status line missing"); return GA; } }, { models: [...models].reverse().concat(model("nova-7", 6, { lifecycle: "deprecated" })), watch: [] }, () => "");
  assert.deepEqual(asked, ["nova-1", "nova-2", "nova-3", "nova-4", "nova-5", "nova-6"]);
  assert.deepEqual(confirmed.get("nova-2"), { error: "Status line missing" });
});

test("an undecided model is loud and changes nothing that was published", () => {
  const core = model("omega-3-core", 0), lite = model("omega-3-lite", 1);
  const previous = { entries: [core, lite], flagshipId: "omega-3-core" };
  const silent: ConfirmationResult = { lifecycle: "unknown", modelClass: "chat" };
  // The flagship's page stops confirming it (reworded, unreadable): it stays published and first, and is reported.
  const kept = buildLineup({ models: [core, lite], watch: [] }, allowed, pages([core, lite], { "omega-3-core": silent }), previous);
  assert.deepEqual(kept.entries.map((m) => m.id), ["omega-3-core", "omega-3-lite"]);
  assert.equal(kept.flagshipId, "omega-3-core");
  assert.deepEqual(heldEntries(kept).map((e) => [e.id, e.shown]), [["omega-3-core", true]]);
  assert.doesNotThrow(() => assertUsableLineup(kept, previous));
  // The same reading with no earlier confirmation publishes nothing for that model.
  assert.deepEqual(buildLineup({ models: [core, lite], watch: [] }, allowed, pages([core, lite], { "omega-3-core": silent })).entries.map((m) => m.id), ["omega-3-lite"]);
  // A provider's own statement still removes a published model at once (the flagship has one more guard, tested below).
  const stated = buildLineup({ models: [core, lite], watch: [] }, allowed, pages([core, lite], { "omega-3-lite": { lifecycle: "deprecated", modelClass: "chat" } }), previous);
  assert.deepEqual(stated.entries.map((m) => m.id), ["omega-3-core"]);
  assert.deepEqual(stated.excluded.map((e) => [e.id, e.held]), [["omega-3-lite", false]]);
  // Free-text wording in the lineup entry is undecided, not a statement: held, and its page is not asked.
  const worded = model("omega-4-next", 0, { undecided: 'description mentions "legacy"' });
  const shifted = [worded, { ...core, position: 1 }, { ...lite, position: 2 }];
  const asked: string[] = [];
  confirmModels({ confirm: ({ model: m }) => { asked.push(m.id); return GA; } }, { models: shifted, watch: [] }, () => "");
  assert.deepEqual(asked, ["omega-3-core", "omega-3-lite"]);
  const withNew = buildLineup({ models: shifted, watch: [] }, allowed, pages(shifted), previous);
  assert.equal(withNew.flagshipId, "omega-3-core", "an undecided model listed first is not the flagship");
  assert.match(heldEntries(withNew)[0].reason, /cannot classify: description mentions "legacy"/);
  assert.doesNotThrow(() => assertUsableLineup(withNew, previous), "the flagship did not change");
});

test("a published model is removed only when the provider delists it or its own page says so", () => {
  const core = model("omega-3-core", 0), lite = model("omega-3-lite", 1);
  const previous = { entries: [core, lite], flagshipId: "omega-3-core" };
  // The lineup document now reads as "deprecated" for a published model (a note that may be about
  // something else), while its own page still states general availability: held, still shown.
  const marked = [core, { ...lite, lifecycle: "deprecated" as const }];
  const asked: string[] = [];
  const confirmed = confirmModels({ confirm: ({ model: m }) => { asked.push(m.id); return GA; } }, { models: marked, watch: [] }, () => "", previous);
  assert.deepEqual(asked, ["omega-3-core", "omega-3-lite"], "the page of a published model is read even when the lineup document rules it out");
  const kept = buildLineup({ models: marked, watch: [] }, allowed, confirmed, previous);
  assert.deepEqual([kept.entries.map((m) => m.id), kept.flagshipId], [["omega-3-core", "omega-3-lite"], "omega-3-core"]);
  assert.deepEqual(heldEntries(kept).map((e) => [e.id, e.shown]), [["omega-3-lite", true]]);
  assert.match(heldEntries(kept)[0].reason, /lineup document now reads as "Provider marks it deprecated", but the model's own page does not say so/);
  // The same for the flagship, and for a type note ("... only") read from the lineup document.
  assert.equal(buildLineup({ models: [{ ...core, lifecycle: "deprecated" as const }, lite], watch: [] }, allowed, pages([core, lite]), previous).flagshipId, "omega-3-core");
  const typed = buildLineup({ models: [{ ...core, modelClass: "other" as const }, lite], watch: [] }, allowed, pages([core, lite]), previous);
  assert.equal(typed.flagshipId, "omega-3-core");
  // Once the model's own page says so, it is removed quietly, with the reason.
  const gone = buildLineup({ models: marked, watch: [] }, allowed, pages([core, lite], { "omega-3-lite": { lifecycle: "deprecated", modelClass: "chat" } }), previous);
  assert.deepEqual([gone.entries.map((m) => m.id), gone.excluded.map((e) => [e.id, e.held])], [["omega-3-core"], [["omega-3-lite", false]]]);
  // A model the provider no longer lists is simply gone.
  assert.deepEqual(buildLineup({ models: [{ ...lite, position: 0 }], watch: [] }, allowed, pages([lite]), previous).entries.map((m) => m.id), ["omega-3-lite"]);
  // A NEW model that the lineup document rules out is excluded without asking its page.
  const fresh = model("omega-4-voice", 0, { modelClass: "other", lifecycle: "unknown" });
  const asked2: string[] = [];
  confirmModels({ confirm: ({ model: m }) => { asked2.push(m.id); return GA; } }, { models: [fresh, { ...core, position: 1 }], watch: [] }, () => "", previous);
  assert.deepEqual(asked2, ["omega-3-core"]);
  // A published model whose lineup entry became unreadable stays shown (matched by ID or by name).
  const unreadable = buildLineup({ models: [lite], watch: [{ id: "(unreadable id)", name: core.name, evidence: [evidence("docs-lineup")], reason: "ID cell is not a code span", position: 0 }] }, allowed, pages([lite]), previous);
  assert.deepEqual([unreadable.entries.map((m) => m.id), unreadable.flagshipId, heldEntries(unreadable).map((e) => e.shown)], [["omega-3-core", "omega-3-lite"], "omega-3-core", [true]]);
});

test("demotion guard: a still-listed flagship is never replaced by a model that was already below it", () => {
  const core = model("omega-3-core", 0), lite = model("omega-3-lite", 1);
  const previous = { entries: [core, lite], flagshipId: "omega-3-core" };
  // The flagship's OWN page now reads as deprecated (say, a feature-retirement row that names it).
  const misread = pages([core, lite], { "omega-3-core": { lifecycle: "deprecated", modelClass: "chat" } });
  const kept = buildLineup({ models: [core, lite], watch: [] }, allowed, misread, previous);
  assert.deepEqual([kept.entries.map((m) => m.id), kept.flagshipId], [["omega-3-core", "omega-3-lite"], "omega-3-core"]);
  assert.deepEqual(heldEntries(kept).map((e) => [e.id, e.shown]), [["omega-3-core", true]]);
  assert.match(heldEntries(kept)[0].reason, /flagship is replaced only by a newly listed model or when the provider stops listing it/);
  assert.doesNotThrow(() => assertUsableLineup(kept, previous));
  // The same reading of a model that is not the flagship removes it: its own page says so.
  const lower = buildLineup({ models: [core, lite], watch: [] }, allowed, pages([core, lite], { "omega-3-lite": { lifecycle: "deprecated", modelClass: "chat" } }), previous);
  assert.deepEqual([lower.entries.map((m) => m.id), heldEntries(lower).length], [["omega-3-core"], 0]);
  // A newly listed model takes over, above or below the retired flagship.
  const fresh = model("omega-4-core", 0);
  const above = buildLineup({ models: [fresh, { ...core, position: 1 }, { ...lite, position: 2 }], watch: [] }, allowed, pages([fresh, core, lite], { "omega-3-core": { lifecycle: "deprecated", modelClass: "chat" } }), previous);
  assert.deepEqual([above.entries.map((m) => m.id), above.flagshipId, heldEntries(above).length], [["omega-4-core", "omega-3-lite"], "omega-4-core", 0]);
  const below = buildLineup({ models: [core, { ...fresh, position: 1 }, { ...lite, position: 2 }], watch: [] }, allowed, pages([fresh, core, lite], { "omega-3-core": { lifecycle: "deprecated", modelClass: "chat" } }), previous);
  assert.deepEqual([below.entries.map((m) => m.id), below.flagshipId], [["omega-4-core", "omega-3-lite"], "omega-4-core"]);
  // The provider stops listing the flagship: the next model leads.
  const delisted = buildLineup({ models: [{ ...lite, position: 0 }], watch: [] }, allowed, pages([lite]), previous);
  assert.deepEqual([delisted.flagshipId, heldEntries(delisted).length], ["omega-3-lite", 0]);
  // The provider moves the retired flagship below another published model: that order is the provider's.
  const moved = buildLineup({ models: [{ ...lite, position: 0 }, { ...core, position: 1 }], watch: [] }, allowed, misread, previous);
  assert.deepEqual([moved.flagshipId, heldEntries(moved).length], ["omega-3-lite", 0]);
});

test("a page ordered by generation: published models the document still files stay, and the flagship moves only to a new model", () => {
  const core = model("omega-3-core", 0), lite = model("omega-3-lite", 1), mini = model("omega-3-mini", 2);
  const previous = { entries: [core, lite, mini], flagshipId: "omega-3-core" };
  const filed = [core, lite, mini].map((m) => ({ id: m.id, url: m.url }));
  const run = (models: DiscoveredModel[], over: Record<string, ConfirmationResult> = {}, alsoListed = filed) => {
    const result = { models, watch: [], alsoListed };
    const asked: string[] = [];
    const confirmed = confirmModels({ confirm: ({ model: m }) => { asked.push(m.id); const said = over[m.id] ?? GA; if ("error" in said) throw new Error(said.error); return said; } }, result, () => "", previous);
    return { lineup: buildLineup(result, allowed, confirmed, previous), asked };
  };
  // A highlight section above the family repeats one lower model: nothing is dropped, and the
  // flagship does not move to a model that was already below it.
  const highlight = run([{ ...lite, position: 0 }]);
  assert.deepEqual(highlight.asked, ["omega-3-lite", "omega-3-core", "omega-3-mini"], "the pages of the models filed further down are read");
  assert.deepEqual(highlight.lineup.entries.map((m) => m.id), ["omega-3-lite", "omega-3-core", "omega-3-mini"]);
  assert.throws(() => assertUsableLineup(highlight.lineup, previous), /Flagship would change to omega-3-lite, which was already in the lineup, while the stored flagship omega-3-core is still listed/);
  // A new generation on top: its models lead, and the older family stays below while its pages still confirm it.
  const next = model("omega-4-core", 0);
  const launch = run([next]);
  assert.deepEqual([launch.lineup.entries.map((m) => m.id), launch.lineup.flagshipId, heldEntries(launch.lineup).length], [["omega-4-core", "omega-3-core", "omega-3-lite", "omega-3-mini"], "omega-4-core", 0]);
  assert.doesNotThrow(() => assertUsableLineup(launch.lineup, previous));
  // The order of the older family is stable from run to run.
  const again = { entries: launch.lineup.entries, flagshipId: launch.lineup.flagshipId };
  const second = buildLineup({ models: [next], watch: [], alsoListed: filed }, allowed, pages([next, core, lite, mini]), again);
  assert.deepEqual(second.entries.map((m) => [m.id, m.position]), launch.lineup.entries.map((m) => [m.id, m.position]));
  // Its own page removes an older model; an unreadable page holds it, still shown; delisting removes it.
  const retired = run([next], { "omega-3-lite": { lifecycle: "deprecated", modelClass: "chat" }, "omega-3-mini": { error: "page not readable" } });
  assert.deepEqual([retired.lineup.entries.map((m) => m.id), heldEntries(retired.lineup).map((e) => [e.id, e.shown]), retired.lineup.carried], [["omega-4-core", "omega-3-core", "omega-3-mini"], [["omega-3-mini", true]], ["omega-3-mini"]]);
  assert.deepEqual(run([next], {}, filed.slice(0, 1)).lineup.entries.map((m) => m.id), ["omega-4-core", "omega-3-core"]);
  // What the document says about a model in its older section follows the removal rule: a
  // deprecated marker removes it once its own page agrees, and holds it (still shown) until then.
  const marked = filed.map((a) => (a.id === "omega-3-mini" ? { ...a, lifecycle: "deprecated" as const } : a));
  const agreed = run([next], { "omega-3-mini": { lifecycle: "deprecated", modelClass: "chat" } }, marked);
  assert.deepEqual([agreed.lineup.entries.map((m) => m.id), heldEntries(agreed.lineup).length, agreed.lineup.excluded.map((e) => [e.id, e.reason])], [["omega-4-core", "omega-3-core", "omega-3-lite"], 0, [["omega-3-mini", "Provider marks it deprecated"]]]);
  const unconfirmed = run([next], {}, marked);
  assert.deepEqual([unconfirmed.lineup.entries.map((m) => m.id), heldEntries(unconfirmed.lineup).map((e) => [e.id, e.shown])], [["omega-4-core", "omega-3-core", "omega-3-lite", "omega-3-mini"], [["omega-3-mini", true]]]);
  assert.match(heldEntries(unconfirmed.lineup)[0].reason, /lineup document now reads as "Provider marks it deprecated", but the model's own page does not say so/);
  // Unclassified wording about it there (an unknown label, a callout, an unreviewed group) holds it, whatever its page says.
  const worded = run([next], { "omega-3-mini": { lifecycle: "deprecated", modelClass: "chat" } }, filed.map((a) => (a.id === "omega-3-lite" ? { ...a, undecided: 'group "Previous models"' } : a)));
  assert.deepEqual([worded.lineup.entries.map((m) => m.id), heldEntries(worded.lineup).map((e) => [e.id, e.shown]), worded.lineup.carried], [["omega-4-core", "omega-3-core", "omega-3-lite"], [["omega-3-lite", true]], ["omega-3-lite"]]);
  assert.match(heldEntries(worded.lineup)[0].reason, /older section says something this site cannot classify: group "Previous models"/);
  // The adapter is asked with what the document says now, so it can check its other documents.
  const seenBy: string[] = [];
  confirmModels({ confirm: ({ model: m }) => { seenBy.push(`${m.id}:${m.lifecycle}`); return GA; } }, { models: [next], watch: [], alsoListed: marked }, () => "", previous);
  assert.deepEqual(seenBy, ["omega-4-core:ga", "omega-3-core:unknown", "omega-3-lite:unknown", "omega-3-mini:deprecated"]);
  // It never publishes a model that was not published before.
  assert.deepEqual(run([next], {}, [...filed, { id: "omega-2-old", url: "https://docs.example-lab.test/models/omega-2-old" }]).lineup.entries.map((m) => m.id), ["omega-4-core", "omega-3-core", "omega-3-lite", "omega-3-mini"]);
  // A reorder among models that were already in the lineup does not move the flagship either.
  const reordered = buildLineup({ models: [{ ...lite, position: 0 }, { ...core, position: 1 }, mini], watch: [] }, allowed, pages([core, lite, mini]), previous);
  assert.throws(() => assertUsableLineup(reordered, previous), /which was already in the lineup, while the stored flagship omega-3-core is still listed/);
});

test("flagship guard counts a held entry at the same position, and the cap never cuts held entries", () => {
  const core = model("omega-3-core", 0), lite = model("omega-3-lite", 1);
  const previous = { entries: [core, lite], flagshipId: "omega-3-core" };
  // The flagship's entry is gone and an unreadable entry sits at position 0, where the next model now also is.
  const tie = buildLineup({ models: [{ ...lite, position: 0 }], watch: [{ id: "(unreadable)", name: null, evidence: [evidence("docs-lineup")], reason: "link above the list", position: 0 }] }, allowed, pages([lite]), previous);
  assert.throws(() => assertUsableLineup(tie, previous), /Flagship would change to omega-3-lite while \(unreadable\) is listed above it/);
  // A held-and-shown flagship is not "above itself".
  const self = buildLineup({ models: [{ ...core, undecided: "odd label" }, lite], watch: [] }, allowed, pages([core, lite]), previous);
  assert.doesNotThrow(() => assertUsableLineup(self, previous));
  // 60 quietly excluded entries first, then one held: the held one survives the cap.
  const many = Array.from({ length: 60 }, (_, i) => model(`omega-old-${i}`, i, { lifecycle: "deprecated" }));
  const last = model("omega-9-new", 60, { undecided: "odd label" });
  const capped = buildLineup({ models: [...many, last, model("omega-3-core", 61)], watch: [] }, allowed, pages([core]));
  assert.deepEqual([capped.excluded.length, heldEntries(capped).map((e) => e.id)], [50, ["omega-9-new"]]);
});

test("a lifecycle word in a model's ID or name holds it, whatever the documents say", () => {
  const core = model("omega-3-core", 1);
  for (const [id, name] of [["omega-4-next-preview", "Omega 4 Next"], ["omega-4-next", "Omega 4 Next (Beta)"], ["omega-4-exp", "Omega 4"], ["omega-4-experimental-0612", "Omega 4"]]) {
    const candidate = model(id, 0, { name });
    // Its page is read, but a page that calls it generally available does not publish it.
    const lineup = buildLineup({ models: [candidate, core], watch: [] }, allowed, pages([candidate, core]));
    assert.deepEqual([lineup.entries.map((m) => m.id), heldEntries(lineup).map((e) => e.id)], [["omega-3-core"], [id]], id);
    assert.match(heldEntries(lineup)[0].reason, /lifecycle word/);
    // The same when the adapter also flags the entry as undecided because of that word.
    const flagged = { ...candidate, undecided: "name carries a lifecycle word" };
    const asked: string[] = [];
    confirmModels({ confirm: ({ model: m }) => { asked.push(m.id); return GA; } }, { models: [flagged, core], watch: [] }, () => "");
    assert.deepEqual(asked, [id, "omega-3-core"], "its page is read");
    // A page that agrees with the word makes it a stated preview: quiet, and no obstacle to a
    // generally available sibling listed below it becoming the flagship.
    const sibling = model("omega-4-core", 1), previous = { entries: [core], flagshipId: "omega-3-core" };
    const listed = [flagged, sibling, { ...core, position: 2 }];
    const agreed = buildLineup({ models: listed, watch: [] }, allowed, pages(listed, { [id]: { lifecycle: "preview", modelClass: "chat" } }), previous);
    assert.deepEqual([agreed.entries.map((m) => m.id), heldEntries(agreed).length, agreed.excluded.map((e) => e.reason)], [["omega-4-core", "omega-3-core"], 0, ["Provider marks it preview"]], id);
    assert.doesNotThrow(() => assertUsableLineup(agreed, previous));
  }
  // Ordinary words that merely contain those letters are not lifecycle words.
  const fine = [model("omega-4-express", 0, { name: "Omega 4 Express" }), model("omega-4-alphabet", 1, { name: "Omega 4 Betatron" })];
  assert.deepEqual(buildLineup({ models: fine, watch: [] }, allowed, pages(fine)).entries.map((m) => m.id), ["omega-4-express", "omega-4-alphabet"]);
});

test("flagship guard: the flagship never changes while something listed above it is undecided", () => {
  const core = model("omega-3-core", 0), lite = model("omega-3-lite", 1);
  const previous = { entries: [core, lite], flagshipId: "omega-3-core" };
  // The provider's page now lists something unreadable first and no longer lists the old flagship.
  const unreadable = { id: "(no model link)", name: "Omega 4 Next", evidence: [evidence("docs-lineup")], reason: "list item has no model link", position: 0 };
  const moved = buildLineup({ models: [{ ...lite, position: 1 }], watch: [unreadable] }, allowed, pages([lite]), previous);
  assert.deepEqual(heldEntries(moved).map((e) => [e.id, e.position]), [["(no model link)", 0]], "an unreadable lineup entry is held, not a quiet sighting");
  assert.equal(moved.flagshipId, "omega-3-lite");
  assert.throws(() => assertUsableLineup(moved, previous), /Flagship would change to omega-3-lite while \(no model link\) is listed above it and undecided/);
  // With no position the unreadable entry counts as listed first.
  const unplaced = buildLineup({ models: [{ ...lite, position: 1 }], watch: [{ ...unreadable, position: undefined }] }, allowed, pages([lite]), previous);
  assert.throws(() => assertUsableLineup(unplaced, previous), /Flagship would change/);
  // A clean reading changes the flagship: a new confirmed model listed first, or the old one stated out.
  const next = model("omega-4-next", 0);
  const clean = buildLineup({ models: [next, { ...core, position: 1 }], watch: [] }, allowed, pages([next, core]), previous);
  assert.equal(clean.flagshipId, "omega-4-next");
  assert.doesNotThrow(() => assertUsableLineup(clean, previous));
  // Something undecided BELOW the new flagship does not block it.
  const below = buildLineup({ models: [next, { ...core, position: 1 }, model("omega-4-mystery", 2)], watch: [] }, allowed, pages([next, core]), previous);
  assert.doesNotThrow(() => assertUsableLineup(below, previous));
  // A sighting without lineup evidence stays a quiet watch entry.
  const sighting = buildLineup({ models: [core], watch: [{ id: "omega-9-rumour", name: null, evidence: [evidence("page-source")], reason: "seen in page source" }] }, allowed, pages([core]), previous);
  assert.deepEqual([sighting.watch.map((w) => w.id), heldEntries(sighting)], [["omega-9-rumour"], []]);
});

const adapter = (over: Partial<ProviderAdapter["fields"]> = {}, identity: () => void = () => {}): ProviderAdapter => {
  const sourceUrl = "https://docs.example-lab.test/models/omega-3-core";
  return {
    provider: "openai", allowed, discoveryDocuments: [], discover: () => ({ models: [], watch: [] }), confirmationDocuments: () => [sourceUrl], confirm: () => GA, detailDocuments: () => [sourceUrl], identity,
    fields: {
      inputs: () => ({ value: ["text", "image"], sourceUrl }), outputs: () => ({ value: ["text"], sourceUrl }),
      context: () => ({ value: { tokens: 500_000, kind: "context" }, sourceUrl }), output: () => ({ value: { tokens: 64_000 }, sourceUrl }),
      reasoning: () => ({ value: { levels: ["low", "high"], mode: null, default: null }, sourceUrl }),
      pricing: () => ({ value: { input: 3, output: 12, changes: [], note: "Standard rates." }, sourceUrl }),
      access: () => ({ value: "Example API", sourceUrl }), availability: () => ({ value: { status: "active", releasedOn: "2026-12-01", retiresOn: null }, sourceUrl }),
      ...over,
    },
  };
};
const ctx = { model: model("omega-3-core", 0), doc: () => "" };

test("one unreadable field stays pending and every other field is verified", () => {
  const t1 = "2026-12-12T01:00:00.000Z";
  const result = enrichFields(adapter({ pricing: () => { throw new Error("Unrecognized pricing note: - Prices triple on weekends."); } }), ctx, {}, t1);
  assert.equal(result.identityError, null);
  assert.deepEqual(result.errors, ["pricing: Unrecognized pricing note: - Prices triple on weekends."]);
  assert.equal(fieldDisplay(result.fields.pricing), "pending"); assert.equal(result.fields.pricing?.value, null); assert.equal(result.fields.pricing?.failedAt, t1);
  for (const name of ["inputs", "outputs", "context", "output", "reasoning", "access", "availability"] as const) { assert.equal(fieldDisplay(result.fields[name]), "verified", name); assert.equal(result.fields[name]?.verifiedAt, t1); }
});

test("a later miss keeps the last verified value with its own date and records the error", () => {
  const t1 = "2026-12-12T01:00:00.000Z", t2 = "2026-12-12T03:00:00.000Z", t3 = "2026-12-12T05:00:00.000Z";
  const first = enrichFields(adapter(), ctx, {}, t1).fields;
  const second = enrichFields(adapter({ pricing: () => { throw new Error("price table missing"); }, context: () => ({ value: { tokens: 600_000, kind: "context" }, sourceUrl: "https://docs.example-lab.test/models/omega-3-core" }) }), ctx, first, t2);
  assert.deepEqual(second.fields.pricing, { value: { input: 3, output: 12, changes: [], note: "Standard rates." }, verifiedAt: t1, sourceUrl: "https://docs.example-lab.test/models/omega-3-core", error: "price table missing", failedAt: t2 });
  assert.equal(fieldDisplay(second.fields.pricing), "kept");
  assert.equal(second.fields.context?.value?.tokens, 600_000); assert.equal(second.fields.context?.verifiedAt, t2);
  const third = enrichFields(adapter(), ctx, second.fields, t3).fields;
  assert.deepEqual([third.pricing?.verifiedAt, third.pricing?.error, third.pricing?.failedAt], [t3, null, null]);
});

test("values outside the sanity bounds, unofficial sources and a wrong page are never published", () => {
  const t1 = "2026-12-12T01:00:00.000Z", verified = enrichFields(adapter(), ctx, {}, t1).fields as ProfileFields;
  const absurd = enrichFields(adapter({ pricing: () => ({ value: { input: 0, output: 9_999_999, changes: [], note: "x" }, sourceUrl: "https://docs.example-lab.test/models/omega-3-core" }), output: () => ({ value: { tokens: 12.5 }, sourceUrl: "https://docs.example-lab.test/models/omega-3-core" }) }), ctx, {}, t1);
  assert.equal(absurd.fields.pricing?.value, null); assert.equal(absurd.fields.output?.value, null); assert.equal(absurd.errors.length, 2);
  const offsite = enrichFields(adapter({ access: () => ({ value: "Example API", sourceUrl: "https://blog.example.test/post" }) }), ctx, {}, t1);
  assert.match(offsite.fields.access?.error ?? "", /not an official document/); assert.equal(offsite.fields.access?.value, null);
  const wrongPage = enrichFields(adapter({}, () => { throw new Error("Model page is for omega-3-lite"); }), ctx, verified, "2026-12-12T03:00:00.000Z");
  assert.equal(wrongPage.identityError, "Model page is for omega-3-lite");
  for (const state of Object.values(wrongPage.fields)) { assert.equal(state?.verifiedAt, t1); assert.match(state?.error ?? "", /identity not confirmed/); }
  assert.equal(wrongPage.fields.pricing?.value?.input, 3);
});

test("invariants hold over random lineups: what is published, what is removed, and when the flagship changes", () => {
  // Deterministic generator, so a failure names a reproducible case.
  let state = 0x9e3779b9;
  const rand = () => { state |= 0; state = (state + 0x6d2b79f5) | 0; let x = Math.imul(state ^ (state >>> 15), 1 | state); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
  const pick = <T,>(items: readonly T[]): T => items[Math.floor(rand() * items.length)];
  const shuffled = <T,>(items: readonly T[]): T[] => { const a = [...items]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const universe = ["omega-1", "omega-2", "omega-3", "omega-4", "omega-5", "omega-6-preview", "omega-7"];
  const out = (c: ConfirmationResult | undefined) => !!c && !("error" in c) && (c.modelClass === "other" || c.lifecycle === "preview" || c.lifecycle === "deprecated");
  // The page states general availability; the type is stated by either document and denied by neither.
  const cleanPage = (c: ConfirmationResult | undefined, l?: DiscoveredModel) => !!c && !("error" in c) && c.lifecycle === "ga" && c.modelClass !== "other" && (c.modelClass === "chat" || l?.modelClass === "chat");
  let flagshipChanges = 0, kept = 0, removed = 0;
  for (let run = 0; run < 4000; run++) {
    const before = rand() < 0.2 ? [] : shuffled(universe.filter((id) => !id.includes("preview"))).slice(0, 1 + Math.floor(rand() * 4)).map((id, i) => model(id, i));
    const previous = before.length ? { entries: before, flagshipId: before[0].id } : null;
    const earlier = new Set(before.map((m) => m.id));
    const listed = shuffled(universe).slice(0, Math.floor(rand() * (universe.length + 1))).map((id, i) => model(id, i, {
      lifecycle: pick(["unknown", "unknown", "unknown", "ga", "deprecated", "preview"] as const),
      modelClass: pick(["unknown", "chat", "chat", "chat", "other"] as const),
      ...(rand() < 0.12 || (id.includes("preview") && rand() < 0.5) ? { undecided: "odd label" } : {}),
      ...(rand() < 0.05 ? { evidence: [evidence("page-source")] } : {}),
    }));
    const confirmed = new Map<string, ConfirmationResult>();
    for (const m of listed) {
      const roll = rand();
      if (roll < 0.55) confirmed.set(m.id, GA);
      else if (roll < 0.65) confirmed.set(m.id, { lifecycle: "unknown", modelClass: "chat" });
      else if (roll < 0.72) confirmed.set(m.id, { lifecycle: "deprecated", modelClass: "chat" });
      else if (roll < 0.78) confirmed.set(m.id, { lifecycle: "preview", modelClass: "chat" });
      else if (roll < 0.84) confirmed.set(m.id, { lifecycle: "ga", modelClass: "other" });
      else if (roll < 0.9) confirmed.set(m.id, { lifecycle: "ga", modelClass: "unknown" });
      else if (roll < 0.95) confirmed.set(m.id, { error: "page not readable" });
    }
    const watch = Array.from({ length: Math.floor(rand() * 3) }, () => {
      const target = pick(universe);
      const form = pick(["id", "name", "url", "junk"] as const);
      const place = pick([undefined, -1, 0, 1, 3, 9]);
      return { id: form === "id" ? target : "(unreadable)", name: form === "name" ? target.toUpperCase() : null, evidence: [evidence(rand() < 0.85 ? "docs-lineup" : "page-source")], reason: "not a list item", ...(place === undefined ? {} : { position: place }), ...(form === "url" ? { url: `https://docs.example-lab.test/models/${target}` } : {}) };
    });
    const alsoListed = rand() < 0.4 ? shuffled(universe).slice(0, 1 + Math.floor(rand() * 4)).map((id) => ({ id, url: `https://docs.example-lab.test/models/${id}`, ...(rand() < 0.3 ? { lifecycle: pick(["deprecated", "preview"] as const) } : {}), ...(rand() < 0.1 ? { modelClass: "other" as const } : {}), ...(rand() < 0.15 ? { undecided: "odd label" } : {}) })) : undefined;
    for (const m of before) if (alsoListed?.some((a) => a.id === m.id) && !confirmed.has(m.id) && rand() < 0.8) confirmed.set(m.id, pick([GA, GA, GA, { lifecycle: "deprecated", modelClass: "chat" }, { lifecycle: "unknown", modelClass: "chat" }, { error: "page not readable" }] as ConfirmationResult[]));
    const lineup = buildLineup({ models: listed, watch, ...(alsoListed ? { alsoListed } : {}) }, allowed, confirmed, previous);
    const label = `run ${run}: ${JSON.stringify({ before: before.map((m) => m.id), listed: listed.map((m) => [m.id, m.lifecycle, m.modelClass, m.undecided ?? "", m.evidence[0].kind]), pages: [...confirmed], watch: watch.map((w) => [w.id, w.name, w.url ?? "", w.position ?? "", w.evidence[0].kind]), also: alsoListed?.map((a) => a.id), entries: lineup.entries.map((m) => m.id), carried: lineup.carried })}`;
    const ids = lineup.entries.map((m) => m.id), carried = new Set(lineup.carried);
    const listedFirstParty = new Map(listed.filter((m) => m.evidence[0].kind === "docs-lineup").map((m) => [m.id, m]));
    assert.equal(new Set(ids).size, ids.length, `no model is published twice; ${label}`);
    assert.equal(lineup.flagshipId, ids[0] ?? null, `the flagship is the first published model; ${label}`);
    // PUBLISHED: confirmed by its own page in this run, or carried over from the stored lineup with a held entry.
    for (const m of lineup.entries) {
      if (carried.has(m.id)) {
        assert.ok(earlier.has(m.id), `only a stored model is carried; ${label}`);
        assert.ok(heldEntries(lineup).some((e) => e.id === m.id && e.shown), `a carried model has a held entry; ${label}`);
        continue;
      }
      const l = listedFirstParty.get(m.id);
      const further = l ? undefined : alsoListed?.find((a) => a.id === m.id);
      if (further && earlier.has(m.id)) { assert.ok(!further.lifecycle && !further.modelClass && !further.undecided && cleanPage(confirmed.get(m.id), m), `a model filed further down stays, uncarried, only while nothing at all is said about it there and its own page confirms it; ${label}`); continue; }
      assert.ok(l && cleanPage(confirmed.get(m.id), l) && l.lifecycle !== "deprecated" && l.lifecycle !== "preview" && l.modelClass !== "other" && !l.undecided && !m.id.includes("preview"), `a published model is listed first-party and its own page confirms it; ${label}`);
    }
    // REMOVED: only when the provider stops listing it, or its own page says so.
    for (const m of before) {
      if (ids.includes(m.id)) { kept++; continue; }
      removed++;
      const unreadableEntry = watch.some((w) => w.evidence[0].kind === "docs-lineup" && (w.id === m.id || w.name === m.name || w.url === m.url));
      assert.ok((!listedFirstParty.has(m.id) && !unreadableEntry && !alsoListed?.some((a) => a.id === m.id)) || out(confirmed.get(m.id)), `a stored model leaves only when delisted or stated out by its own page; ${label}`);
    }
    // FLAGSHIP: when a usable lineup changes it, the new one was confirmed in this run, nothing
    // unknown sits at or above it, and a still-listed-first stored flagship only yields to a new model.
    let usable = true;
    try { assertUsableLineup(lineup, previous); } catch { usable = false; }
    if (usable && previous && lineup.flagshipId !== previous.flagshipId) {
      flagshipChanges++;
      const next = lineup.entries[0], old = listedFirstParty.get(previous.flagshipId);
      assert.ok(!carried.has(next.id) && cleanPage(confirmed.get(next.id), listedFirstParty.get(next.id)), `a new flagship was confirmed in this run; ${label}`);
      assert.ok(!heldEntries(lineup).some((e) => !e.shown && e.position <= next.position), `nothing unknown is listed at or above a new flagship; ${label}`);
      assert.ok(!earlier.has(next.id) || !ids.includes(previous.flagshipId), `while the stored flagship is still in the lineup, only a newly listed model takes over; ${label}`);
      if (old && old.position <= next.position && earlier.has(next.id)) assert.fail(`a flagship the provider still lists first never yields to a model that was already in the lineup; ${label}`);
    }
  }
  assert.ok(flagshipChanges > 100 && kept > 1000 && removed > 300, `the generator exercises the rules (${flagshipChanges} flagship changes, ${kept} kept, ${removed} removed)`);
});
