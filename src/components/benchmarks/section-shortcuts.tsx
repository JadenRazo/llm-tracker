"use client";

import type { MouseEvent } from "react";

/**
 * Links to the page's own sections, in the words of their headings. A plain
 * click scrolls to the section and moves focus to its heading, so the next Tab
 * continues from there. The address and the history are left alone: this page
 * keeps its selection in the address, and a hash entry made outside the router
 * would not restore that selection on Back. Without JavaScript, or with a
 * modified click, each one is an ordinary fragment link.
 */
export function SectionShortcuts({ label, sections }: { label: string; sections: readonly (readonly [id: string, heading: string])[] }) {
  const jump = (event: MouseEvent<HTMLAnchorElement>, id: string) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const heading = document.getElementById(id);
    if (!heading) return;
    event.preventDefault();
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
    heading.scrollIntoView();
  };
  return (
    <nav className="compare-shortcuts" aria-label={label}>
      <span aria-hidden>{label}</span>
      {sections.map(([id, heading]) => <a key={id} href={`#${id}`} onClick={(event) => jump(event, id)}>{heading}</a>)}
    </nav>
  );
}
