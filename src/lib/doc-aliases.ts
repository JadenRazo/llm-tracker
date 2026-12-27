import type { CliReference } from "@/lib/db/schema";

/** The other names of a command, as its row keeps them. */
export function getAliases(metadata: CliReference["metadata"] | undefined): string[] {
  const raw = (metadata as Record<string, unknown> | null)?.aliases;
  if (!Array.isArray(raw)) return [];
  return raw.filter((a): a is string => typeof a === "string" && a.length > 0);
}
