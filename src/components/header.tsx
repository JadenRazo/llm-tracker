"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { clsx } from "clsx";
import { Menu, Rss, X } from "lucide-react";
import { PROVIDERS, type Provider } from "@/lib/providers";
import {
  isSectionActive,
  providerFromPathname,
  swapProviderInPath,
} from "@/lib/provider-route";
import { getProviderMeta, getProviderStyle } from "@/lib/provider-meta";
import { TrackerMark } from "@/components/tracker-mark";

const LINKS = [
  { suffix: "", label: "Commands" },
  { suffix: "/models", label: "Models" },
  { suffix: "/releases", label: "Releases" },
  { suffix: "/tips", label: "Tips" },
  { suffix: "/guides", label: "Guides" },
  { suffix: "/changelog", label: "Changelog" },
  { suffix: "/status", label: "Status" },
];

export interface HeaderProps {
  contentAvailability?: { tips: Provider[]; guides: Provider[] };
}

export function Header({ contentAvailability }: HeaderProps = {}) {
  const pathname = usePathname() ?? "/";
  // The page for a wrong address is made once for all of them, without the lab that such an address may name.
  const [lost] = useState(() => (typeof document !== "undefined" && document.querySelector(".lost") ? pathname : null));
  const provider = pathname === lost ? undefined : providerFromPathname(pathname);
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const linkProvider = provider ?? "claude";
  const links = LINKS.filter(({ suffix }) => {
    if (!contentAvailability) return true;
    if (suffix === "/tips")
      return contentAvailability.tips.includes(linkProvider);
    if (suffix === "/guides")
      return contentAvailability.guides.includes(linkProvider);
    return true;
  });

  useEffect(() => {
    setOpen(false);
  }, [pathname]);
  useEffect(() => {
    const media = window.matchMedia("(min-width: 64rem)");
    const closeOnDesktop = () => {
      if (media.matches) setOpen(false);
    };
    media.addEventListener("change", closeOnDesktop);
    return () => media.removeEventListener("change", closeOnDesktop);
  }, []);
  useEffect(() => {
    const panel = dialog.current;
    if (!panel) return;
    if (!open) {
      if (panel.open) panel.close();
      return;
    }
    panel.showModal();
    const menuTrigger = trigger.current;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
      if (panel.open) panel.close();
      menuTrigger?.focus();
    };
  }, [open]);

  const providerLinks = (mobile = false) => (
    <nav
      aria-label={mobile ? "Mobile providers" : "Providers"}
      className="provider-switcher"
    >
      {PROVIDERS.map((p) => {
        let target = swapProviderInPath(pathname, p);
        const section = target.split("/")[2];
        if (
          contentAvailability &&
          (section === "tips" || section === "guides") &&
          !contentAvailability[section].includes(p)
        )
          target = `/${p}`;
        return (
          <Link
            key={p}
            href={target}
            prefetch={false}
            aria-current={provider === p ? "true" : undefined}
            style={getProviderStyle(p)}
            onClick={() => setOpen(false)}
          >
            <span className="provider-dot" aria-hidden />
            {getProviderMeta(p).label}
          </Link>
        );
      })}
    </nav>
  );
  const sectionLinks = (mobile = false) => (
    <nav
      aria-label={mobile ? "Mobile sections" : "Sections"}
      className={mobile ? "mobile-sections" : "section-nav"}
    >
      {links.map(({ suffix, label }) => (
        <Link
          key={label}
          href={`/${linkProvider}${suffix}`}
          prefetch={false}
          aria-current={
            provider && isSectionActive(pathname, provider, suffix)
              ? "page"
              : undefined
          }
          onClick={() => setOpen(false)}
        >
          {label}
        </Link>
      ))}
    </nav>
  );

  return (
    <header className="site-header" style={provider ? getProviderStyle(provider) : undefined}>
      <div className="header-inner">
        <Link href="/" prefetch={false} className="site-brand" aria-label="LLM Tracker home">
          <TrackerMark />
          LLM Tracker
        </Link>
        <div className="hidden items-center gap-7 lg:flex">
          <Link
            href="/"
            prefetch={false}
            aria-current={pathname === "/" ? "page" : undefined}
            className={clsx("overview-link", pathname === "/" && "is-current")}
          >
            Models
          </Link>
          <Link href="/compare" prefetch={false} aria-current={pathname === "/compare" ? "page" : undefined} className={clsx("overview-link", pathname === "/compare" && "is-current")}>Compare</Link>
          <Link href="/history" prefetch={false} aria-current={pathname === "/history" ? "page" : undefined} className={clsx("overview-link", pathname === "/history" && "is-current")}>History</Link>
          {providerLinks()}
        </div>
        <Link
          href="/subscribe"
          prefetch={false}
          aria-current={pathname === "/subscribe" ? "page" : undefined}
          className="quiet-link ml-auto hidden gap-2 lg:inline-flex"
        >
          <Rss size={15} aria-hidden />
          Subscribe
        </Link>
        <button
          ref={trigger}
          type="button"
          onClick={() => setOpen(true)}
          aria-expanded={open}
          aria-controls="mobile-nav"
          aria-label="Open menu"
          className="icon-button lg:hidden"
        >
          <Menu size={22} aria-hidden />
        </button>
        {/* Without JavaScript this link stands in for the button: the same menu then opens in the page. */}
        <a href="#mobile-nav" className="icon-button" aria-label="Open menu"><Menu size={22} aria-hidden /></a>
      </div>
      {provider ? (
        <div className="hidden border-t border-[var(--color-border)] lg:block">
          <div className="header-sections">{sectionLinks()}</div>
        </div>
      ) : null}
      <dialog
        ref={dialog}
        id="mobile-nav"
        aria-label="Navigation"
        className="mobile-dialog"
        onKeyDown={(event) => {
          if (event.key !== "Tab") return;
          const focusable = Array.from(
            event.currentTarget.querySelectorAll<HTMLElement>(
              "a[href], button:not([disabled]), input, select, [tabindex='0']",
            ),
          ).filter((element) => element.getClientRects().length > 0);
          const first = focusable[0];
          const last = focusable[focusable.length - 1];
          if (
            event.shiftKey &&
            (document.activeElement === first ||
              document.activeElement === event.currentTarget)
          ) {
            event.preventDefault();
            last?.focus();
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first?.focus();
          }
        }}
        onCancel={() => setOpen(false)}
        onClose={() => setOpen(false)}
        onClick={(event) => {
          if (event.target === event.currentTarget) setOpen(false);
        }}
      >
        <div className="mobile-dialog-body">
          <div className="mb-5 flex items-center justify-between">
            <span className="font-semibold">Explore LLM Tracker</span>
            <button
              type="button"
              aria-label="Close menu"
              className="icon-button"
              onClick={() => setOpen(false)}
            >
              <X size={20} aria-hidden />
            </button>
          </div>
          <Link
            href="/"
            prefetch={false}
            onClick={() => setOpen(false)}
            aria-current={pathname === "/" ? "page" : undefined}
            className="mobile-overview"
          >
            Models
          </Link>
          <Link href="/compare" prefetch={false} onClick={() => setOpen(false)} aria-current={pathname === "/compare" ? "page" : undefined} className="mobile-overview">Compare models</Link>
          <Link href="/history" prefetch={false} onClick={() => setOpen(false)} aria-current={pathname === "/history" ? "page" : undefined} className="mobile-overview">Every model by date</Link>
          {providerLinks(true)}
          <p className="mb-2 mt-6 text-ui-sm text-[var(--color-text-muted)]">
            Explore {getProviderMeta(linkProvider).label}
          </p>
          {sectionLinks(true)}
          <Link
            href="/subscribe"
            prefetch={false}
            aria-current={pathname === "/subscribe" ? "page" : undefined}
            onClick={() => setOpen(false)}
            className="quiet-link mt-5 inline-flex gap-2"
          >
            <Rss size={16} aria-hidden />
            Subscribe to the feed
          </Link>
        </div>
      </dialog>
    </header>
  );
}
