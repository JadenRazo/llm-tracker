// Per-field enrichment. Each field is read on its own; one unreadable field
// never discards another, and never discards the value verified earlier.

import { FIELD_NAMES, fieldSchemas, type DetailContext, type FieldName, type FieldState, type FieldValues, type ProfileFields, type ProviderAdapter } from "./types";

export const diagnostic = (error: unknown): string => (error instanceof Error ? error.message : "Field could not be read").replace(/[^\x20-\x7E]/g, "?").slice(0, 300);

function failed<T>(previous: FieldState<T> | undefined, error: string, now: string): FieldState<T> {
  return { value: previous?.value ?? null, verifiedAt: previous?.verifiedAt ?? null, sourceUrl: previous?.sourceUrl ?? null, ...(previous?.alsoFrom?.length ? { alsoFrom: previous.alsoFrom } : {}), error, failedAt: now };
}

/**
 * Read every field of one model. `identityError` is set when the page is not
 * this model's page; then no field is read from it and each keeps its last
 * verified value.
 */
export function enrichFields(adapter: ProviderAdapter, ctx: DetailContext, previous: ProfileFields, now: string): { fields: ProfileFields; identityError: string | null; errors: string[] } {
  const fields: ProfileFields = {}, errors: string[] = [];
  let identityError: string | null = null;
  try { adapter.identity(ctx); } catch (error) { identityError = diagnostic(error); errors.push(`identity: ${identityError}`); }
  const set = <K extends FieldName>(name: K, state: FieldState<FieldValues[K]>) => { (fields as Record<FieldName, unknown>)[name] = state; };
  for (const name of FIELD_NAMES) {
    const before = previous[name] as FieldState<FieldValues[typeof name]> | undefined;
    if (identityError) { set(name, failed(before, `Model page identity not confirmed: ${identityError}`, now)); continue; }
    try {
      const read = adapter.fields[name](ctx);
      const value = fieldSchemas[name].parse(read.value) as FieldValues[typeof name];
      const alsoFrom = [...new Set(read.alsoFrom ?? [])].filter((url) => url !== read.sourceUrl);
      if (![read.sourceUrl, ...alsoFrom].every((url) => adapter.allowed(url))) throw new Error("Field source is not an official document");
      set(name, { value, verifiedAt: now, sourceUrl: read.sourceUrl, ...(alsoFrom.length ? { alsoFrom } : {}), error: null, failedAt: null });
    } catch (error) {
      const message = diagnostic(error);
      errors.push(`${name}: ${message}`);
      set(name, failed(before, message, now));
    }
  }
  return { fields, identityError, errors };
}

export type FieldDisplay = "verified" | "kept" | "pending";
/** verified: read on the latest attempt. kept: an older verified value, latest attempt failed. pending: never verified. */
export function fieldDisplay(state: FieldState<unknown> | undefined): FieldDisplay {
  if (!state || state.value === null || state.verifiedAt === null) return "pending";
  return state.error ? "kept" : "verified";
}
