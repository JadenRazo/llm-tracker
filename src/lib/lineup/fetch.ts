import { createHash } from "node:crypto";

export const documentHash = (body: string) => createHash("sha256").update(body).digest("hex");
export interface FetchedDocument { url: string; body: string; hash: string; etag?: string; lastModified?: string }
export interface DocumentStore {
  /** `fetchedAt`: when the copy was last fetched or confirmed current by a 304. */
  load(url: string): Promise<(FetchedDocument & { fetchedAt?: Date }) | null>;
  save(document: FetchedDocument): Promise<void>;
  /** Records that a 304 confirmed the stored copy is current. */
  touch?(url: string): Promise<void>;
}
export interface ReadOptions {
  /** Use the stored copy without any request while it is younger than this. */
  maxAgeMs?: number;
}
export interface FetchLimits { requests: number; deadlineMs: number }
/** Per provider per run, discovery and enrichment together. */
export const RUN_LIMITS: FetchLimits = { requests: 14, deadlineMs: 60_000 };
const MAX_BODY_BYTES = 2 * 1024 * 1024;

/**
 * Conditional GET of official documents. Durable validators and bodies travel
 * together; no redirects; every URL must pass the adapter's allowlist, so a
 * link found in a document never grants a fetch by itself.
 */
export function documentReader(allowed: (url: string) => boolean, store: DocumentStore, fetcher: typeof fetch = fetch, limits: FetchLimits = RUN_LIMITS, now: () => number = Date.now) {
  const deadline = now() + limits.deadlineMs;
  let requests = 0;
  const read = async (url: string, options: ReadOptions = {}): Promise<FetchedDocument> => {
    if (!allowed(url)) throw new Error("Document URL is not allowed");
    const cached = await store.load(url);
    const usable = cached && cached.body && documentHash(cached.body) === cached.hash ? cached : null;
    if (usable && options.maxAgeMs !== undefined && usable.fetchedAt && now() - usable.fetchedAt.getTime() < options.maxAgeMs) return usable;
    for (let attempt = 0; attempt < 2; attempt++) {
      if (++requests > limits.requests || now() >= deadline) throw new Error("Lineup fetch budget exhausted");
      const headers: Record<string, string> = { "User-Agent": "llm-tracker/0.1 (+https://llm.raizhost.com)", Accept: url.endsWith(".md") ? "text/markdown" : "text/html" };
      if (attempt === 0 && usable?.etag) headers["If-None-Match"] = usable.etag;
      if (attempt === 0 && usable?.lastModified) headers["If-Modified-Since"] = usable.lastModified;
      const response = await fetcher(url, { headers, redirect: "manual", signal: AbortSignal.timeout(Math.max(1, Math.min(12_000, deadline - now()))) });
      if (response.status === 304) {
        await response.body?.cancel();
        if (usable) { await store.touch?.(url); return usable; }
        if (attempt === 0) continue;
        throw new Error("304 response has no retained matching source body");
      }
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(`Official document returned HTTP ${response.status}`);
      }
      if (Number(response.headers.get("content-length")) > MAX_BODY_BYTES) {
        await response.body?.cancel(); throw new Error("Official document exceeds 2 MiB limit");
      }
      const reader = response.body?.getReader();
      if (!reader) throw new Error("Official document body missing");
      let size = 0; const chunks: Uint8Array[] = [];
      try {
        while (true) {
          const part = await reader.read(); if (part.done) break;
          size += part.value.byteLength;
          if (size > MAX_BODY_BYTES) { await reader.cancel(); throw new Error("Official document exceeds 2 MiB limit"); }
          chunks.push(part.value);
        }
      } finally { reader.releaseLock(); }
      // PostgreSQL text cannot hold NUL, and no document needs it.
      const body = Buffer.concat(chunks).toString("utf8").replace(/\x00/g, "");
      if (!body.trim()) throw new Error("Official document is empty");
      const result: FetchedDocument = { url, body, hash: documentHash(body), etag: response.headers.get("etag") ?? undefined, lastModified: response.headers.get("last-modified") ?? undefined };
      await store.save(result);
      return result;
    }
    throw new Error("Document retrieval failed");
  };
  return Object.assign(read, { remaining: () => Math.max(0, limits.requests - requests), expired: () => now() >= deadline });
}
