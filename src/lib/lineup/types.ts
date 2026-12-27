// Contract between discovery, enrichment, storage and the pages.
//
// Discovery answers "which models does the provider list today, in what order".
// Enrichment answers "what does each model's own page say", one field at a time.
// A model is published by discovery alone; a field that cannot be read is
// pending or keeps its last verified value. Nothing here names a model, a model
// family or a naming pattern: every identifier and label comes from a document.

import { z } from "zod";
import type { Provider } from "@/lib/providers";

export const LINEUP_PARSER_VERSION = "2026-12-12.2";

/** Where a model ID was seen. */
export const EVIDENCE_KINDS = ["docs-lineup", "docs-model-page", "release-notes", "model-list-api", "third-party-catalog", "page-source", "other"] as const;
export type EvidenceKind = (typeof EVIDENCE_KINDS)[number];
/** Only these kinds, on the provider's own allowlisted hosts, can publish a model. */
export const FIRST_PARTY_KINDS: readonly EvidenceKind[] = ["docs-lineup", "release-notes", "model-list-api"];

export interface Evidence {
  kind: EvidenceKind;
  /** The document the ID was read from. */
  url: string;
  /** sha256 of that document's body, when it was fetched by this service. */
  hash?: string;
  seenAt: string;
  note?: string;
}

/** As the provider states it. "unknown" (not stated) is never published. */
export type Lifecycle = "ga" | "preview" | "deprecated" | "unknown";
/** "chat": a general text-generation model. Decided from the provider's own grouping or labels. */
export type ModelClass = "chat" | "other" | "unknown";

export interface DiscoveredModel {
  /** The provider's API model ID, exactly as written in the document. */
  id: string;
  name: string;
  /** The provider's own one-line description, when the lineup document has one. */
  tagline: string | null;
  /** The official page for this model. Must satisfy the adapter's allowlist. */
  url: string;
  /** 0-based position in the provider's own ordering of its current lineup. */
  position: number;
  lifecycle: Lifecycle;
  modelClass: ModelClass;
  /** Release date from a first-party document that states one (YYYY-MM-DD), else null. */
  releasedOn: string | null;
  evidence: Evidence[];
  /**
   * Set when the lineup document says something about this entry that the
   * adapter cannot classify with certainty: lifecycle or access wording in free
   * text, an unreviewed badge or annotation. The model is then held, whatever
   * its page says. Structured statements (a status cell, a reviewed badge or
   * annotation, a "deprecated" group) go in `lifecycle` / `modelClass` instead.
   */
  undecided?: string;
}

/**
 * A sighting that is not a published model. With lineup evidence (`docs-lineup`
 * on an official page) it means "an entry of the current-lineup section that
 * could not be read", which is held and reported; give its position when known.
 * Any other sighting (an ID in prose, an older table, another site) must carry
 * another evidence kind and stays quiet.
 */
export interface WatchEntry { id: string; name: string | null; evidence: Evidence[]; reason: string; position?: number; /** The model page the entry links to, when known, in the same form as `DiscoveredModel.url`. */ url?: string }
/**
 * A listed model that is not shown. `held` is false when the provider states
 * why (preview, deprecated, not a text model) and true when its documents do
 * not say enough to decide: a held entry needs a person and is reported in
 * health until it resolves.
 */
export interface ExcludedEntry { id: string; name: string; reason: string; held: boolean; position: number; /** Held, but still published from an earlier confirmed run. */ shown?: true }
/** What one document states about a model's availability and type. */
export interface Confirmation { lifecycle: Lifecycle; modelClass: ModelClass }
export type ConfirmationResult = Confirmation | { error: string };
/** A model page that the lineup document still links below its current-lineup section. */
export interface AlsoListed { id: string; url: string }
export interface DiscoveryResult {
  models: DiscoveredModel[];
  watch: WatchEntry[];
  /**
   * Every model page that the lineup document still links below its
   * current-lineup section, for a provider whose page is ordered by generation
   * (an older family further down the same page). It never publishes anything
   * and states nothing: it only tells the rules that a model which is already
   * published has not been delisted. Such a model stays shown and is held for
   * a person, until its own page rules it out or the page stops linking it.
   * `url` is in the same form as `DiscoveredModel.url`.
   */
  alsoListed?: AlsoListed[];
}

// ---- Per-field enrichment ---------------------------------------------------

const count = z.number().int().positive().max(100_000_000);
/** A published paid rate. Zero is a free tier, which is access, not a price. */
const rate = z.number().positive().max(100_000);
const multiplier = z.number().positive().max(100);
export const MODALITIES = ["text", "image", "audio", "video", "pdf", "document"] as const;
const modality = z.enum(MODALITIES);
const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((v) => new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v);
const uniqueList = z.array(modality).min(1).refine((v) => new Set(v).size === v.length, "Duplicate modality");

/** Sanity bounds for every field. A value outside them is a field error, never a published value. */
export const fieldSchemas = {
  inputs: uniqueList,
  outputs: uniqueList,
  context: z.object({ tokens: count, kind: z.enum(["input", "total", "shared", "context"]), maxInput: count.optional() }).strict()
    .refine((v) => (v.maxInput ?? 0) <= v.tokens, "Input exceeds context budget"),
  output: z.object({ tokens: count, extended: count.optional() }).strict(),
  reasoning: z.object({ levels: z.array(z.string().min(1).max(30)).max(12).nullable(), mode: z.string().max(80).nullable(), default: z.string().max(30).nullable() }).strict(),
  pricing: z.object({
    /** USD per million tokens, standard tier, exactly as published. */
    input: rate, output: rate,
    /**
     * USD per million tokens of text the model reads again from the cache: not the price of writing or
     * storing it. Absent when the page does not state one that could be read, and in values stored
     * before 26 December 2026. Never a reason to refuse the price it belongs to.
     */
    cachedInput: rate.optional(),
    /** True when the provider prefixes the rate with "From": the rate is a floor, not the single price. */
    startingAt: z.boolean().optional(),
    changes: z.array(z.object({ effectiveAt: isoDay, input: rate, output: rate, cachedInput: rate.optional() }).strict()).max(4)
      .refine((v) => v.every((c, i) => i === 0 || c.effectiveAt > v[i - 1].effectiveAt), "Price changes must be strictly chronological"),
    /**
     * Long-context pricing exactly as published: dollar rates when the page
     * states dollars, multipliers when it states multipliers. Never converted.
     */
    longContext: z.object({
      above: count, input: rate.optional(), output: rate.optional(), cachedInput: rate.optional(),
      inputMultiplier: multiplier.optional(), outputMultiplier: multiplier.optional(), cachedInputMultiplier: multiplier.optional(),
    }).strict()
      .refine((v) => (v.input !== undefined && v.output !== undefined) !== (v.inputMultiplier !== undefined && v.outputMultiplier !== undefined), "Long-context price must be stated as dollars or as multipliers")
      .refine((v) => (v.cachedInput === undefined || v.input !== undefined) && (v.cachedInputMultiplier === undefined || v.inputMultiplier !== undefined), "Long-context cached price must be stated in the form of the input price").optional(),
    note: z.string().min(1).max(1000),
  }).strict(),
  access: z.string().min(1).max(300),
  availability: z.object({ status: z.enum(["active", "preview", "deprecated"]), releasedOn: isoDay.nullable(), retiresOn: isoDay.nullable() }).strict(),
} as const;
export const FIELD_NAMES = Object.keys(fieldSchemas) as FieldName[];
export type FieldName = keyof typeof fieldSchemas;
export type FieldValues = { [K in FieldName]: z.infer<(typeof fieldSchemas)[K]> };

/**
 * One field of one model.
 *   value null, error null     -> not attempted yet: pending verification
 *   value null, error set      -> never verified: pending verification, error recorded
 *   value set,  error null     -> verified at verifiedAt
 *   value set,  error set      -> the last verified value, kept with its own older
 *                                 verifiedAt, while the latest attempt failed at failedAt
 */
export interface FieldState<T> {
  value: T | null;
  verifiedAt: string | null;
  /** The document the value was read from. */
  sourceUrl: string | null;
  /** Other official documents the value also depends on (a shared rule page, a changelog). */
  alsoFrom?: string[];
  error: string | null;
  failedAt: string | null;
}
export type ProfileFields = { [K in FieldName]?: FieldState<FieldValues[K]> };

export interface SourceDoc { url: string; body: string; hash: string }
export interface DetailContext {
  model: DiscoveredModel;
  /** Body of a fetched document. Throws when that document was not fetched. */
  doc(url: string): string;
}
export type FieldExtractors = { [K in FieldName]: (ctx: DetailContext) => { value: FieldValues[K]; sourceUrl: string; alsoFrom?: string[] } };

export interface ProviderAdapter {
  provider: Provider;
  /** A discovered link never grants permission to fetch an arbitrary URL. */
  allowed(url: string): boolean;
  /** Documents read on every discovery tick. Keep this to the lineup and at most two corroborating pages. */
  discoveryDocuments: readonly string[];
  /** Documents that may be missing without failing discovery (release notes, deprecations). */
  optionalDiscoveryDocuments?: readonly string[];
  /**
   * Read the provider's own lineup. Throws only when the lineup document as a
   * whole cannot be read; one odd entry becomes a watch entry instead.
   * `doc` returns null for an optional document that could not be fetched.
   */
  discover(doc: (url: string) => string | null, seenAt: string): DiscoveryResult;
  /**
   * The lineup document says what the provider lists; this says whether the
   * model's OWN official page positively states that it is generally
   * available and a text model. Both are needed to publish. Read the page's
   * explicit status statement and stated output type only: silence, a missing
   * badge or a section heading is "unknown". Throws when the page is not the
   * page of this exact model.
   */
  confirmationDocuments(model: DiscoveredModel): string[];
  confirm(ctx: DetailContext): Confirmation;
  /** The model's own page first, then shared auxiliary pages (at most four URLs per model). */
  detailDocuments(model: DiscoveredModel): string[];
  /** Throws unless the model's page is the page of this exact model ID and name. */
  identity(ctx: DetailContext): void;
  fields: FieldExtractors;
}
