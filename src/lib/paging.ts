// Pages of a long list. The page is part of the address (?page=2), so every
// older entry has a link that works without JavaScript.

export interface PageSlice { page: number; pages: number; offset: number }

/** The page asked for, or 1 for anything that is not a page number. */
export function parsePage(raw: string | string[] | undefined): number {
  return typeof raw === "string" && /^[1-9]\d{0,5}$/.test(raw) ? Number(raw) : 1;
}

/** Whether a request names the page by its one address: nothing for the first one, else its plain number. */
export const isPageAddress = (raw: string | string[] | undefined, page: number) => raw === (page === 1 ? undefined : String(page));

/**
 * Where a page starts. A page behind the last one is the last one, because a list may have been longer when a link was
 * made. The pages here redirect every other way to ask for a page ("0", "0002", one too far) to its address.
 */
export function pageSlice(total: number, size: number, wanted: number): PageSlice {
  const pages = Math.max(1, Math.ceil(total / size)), page = Math.min(Math.max(1, wanted), pages);
  return { page, pages, offset: (page - 1) * size };
}

/** The page numbers to offer: the ends, this page and its neighbours. null stands for a gap of two pages or more. */
export function pageNumbers(page: number, pages: number): (number | null)[] {
  const shown = [...new Set([1, page - 1, page, page + 1, pages])].filter((n) => n >= 1 && n <= pages).sort((a, b) => a - b);
  return shown.flatMap((n, i) => { const gap = i ? n - shown[i - 1] : 1; return gap === 1 ? [n] : gap === 2 ? [n - 1, n] : [null, n]; });
}

/** The first page is the plain address, which is the one the CDN and other sites know. */
export const pageHref = (path: string, page: number) => (page === 1 ? path : `${path}${path.includes("?") ? "&" : "?"}page=${page}`);
