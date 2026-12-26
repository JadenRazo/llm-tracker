/**
 * A stored address, if it may become a link; null for any other, which is then shown as text. Addresses come from other
 * sites' feeds: only a plain web address leads somewhere a visitor expects, and "javascript:" or "data:" never does.
 */
export const webLink = (stored: string | null | undefined): string | null => (stored && /^https?:\/\/[\x21-\x7e]+$/i.test(stored) ? stored : null);
