"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";

/** A thin line that grows along the top while the next page is fetched. Pages are sent whole, so a click would otherwise show nothing until they arrive. */
export function GoingLine() {
  const path = usePathname();
  const [from, setFrom] = useState<string | null>(null);

  useEffect(() => {
    function click(event: MouseEvent) {
      const link = event.target instanceof Element ? event.target.closest("a") : null;
      if (!link || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      if (link.target || link.hasAttribute("download") || link.origin !== location.origin || link.pathname === location.pathname) return;
      setFrom(location.pathname);
    }
    document.addEventListener("click", click);
    return () => document.removeEventListener("click", click);
  }, []);

  // A click on a file or a failed visit never changes the path: give up quietly.
  useEffect(() => {
    if (from === null) return;
    const timer = setTimeout(() => setFrom(null), 10_000);
    return () => clearTimeout(timer);
  }, [from]);

  return <div className="going-line" data-going={from !== null && from === path ? "" : undefined} aria-hidden />;
}
