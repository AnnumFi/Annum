"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { GROUPS, MENU_WIDE, NAV, SITE } from "@/lib/site";
import { GitHub, HalfDisc, Mark, XLogo } from "./Icons";

const on = (path: string, href: string) => path === href || path.startsWith(href + "/");

/** The full-width header: wordmark top left, section nav, the menu, GitHub and X, the edition toggle, and the way into the app last. */
export function Header() {
  const path = usePathname();
  const [solid, setSolid] = useState(false);
  const [open, setOpen] = useState(false);
  const [seen, setSeen] = useState(path);

  // the menu closes whenever the page changes
  if (seen !== path) {
    setSeen(path);
    setOpen(false);
  }

  useEffect(() => {
    let tick = false;
    const read = () => {
      tick = false;
      // over the homepage's photograph the header stays clear until the picture has scrolled by
      const hero = document.querySelector(".hero");
      const line = hero ? (window.innerWidth <= 820 ? 40 : window.innerHeight * 0.72) : 12;
      setSolid(window.scrollY > line);
    };
    const onScroll = () => {
      if (!tick) {
        tick = true;
        requestAnimationFrame(read);
      }
    };
    read();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [path]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  // The edition changes in one smooth crossfade of the whole screen, instead of every colour, photo and haze on the
  // page easing on its own (that was what made the switch stutter on a long page).
  const toggleTheme = () => {
    const root = document.documentElement;
    const t = root.getAttribute("data-theme") === "dark" ? "light" : "dark";
    const apply = () => {
      root.setAttribute("data-theme", t);
      try {
        localStorage.setItem("annum-theme", t);
      } catch {}
    };
    root.classList.add("theme-snap");
    const done = () => root.classList.remove("theme-snap", "theme-vt");
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (still || typeof document.startViewTransition !== "function") {
      apply();
      requestAnimationFrame(() => requestAnimationFrame(done));
      return;
    }
    root.classList.add("theme-vt");
    document.startViewTransition(apply).finished.finally(done);
  };

  return (
    <>
      <header className={`hd${solid || open ? " solid" : ""}`} id="hd">
        <Link className="brand" href="/" prefetch aria-label="Annum home">
          <Mark id="logo-mark" />
        </Link>
        <div className="hd-r">
          <nav className="nav" aria-label="Primary">
            {NAV.map((n) => (
              <Link key={n.href} href={n.href} prefetch className={on(path, n.href) ? "on" : undefined} aria-current={on(path, n.href) ? "page" : undefined}>{n.label}</Link>
            ))}
          </nav>
          <button className="ic menu-b" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-controls="menu" aria-label={open ? "Close the menu" : "Open the menu"}>
            <svg viewBox="0 0 24 24" aria-hidden="true">{open ? <path d="M5.3 4.2 12 10.9l6.7-6.7 1.1 1.1L13.1 12l6.7 6.7-1.1 1.1L12 13.1l-6.7 6.7-1.1-1.1L10.9 12 4.2 5.3Z" /> : <path d="M3 6.2h18v1.5H3Zm0 5.05h18v1.5H3Zm0 5.05h18v1.5H3Z" />}</svg>
          </button>
          <a className="ic" href={SITE.github} aria-label="GitHub"><GitHub /></a>
          <a className="ic" href={SITE.x} aria-label="X"><XLogo /></a>
          <button className="ic" id="theme-toggle" onClick={toggleTheme} aria-label="Switch between the night and day edition"><HalfDisc /></button>
          <Link className="buy" href="/lock" prefetch>Launch app</Link>
        </div>
      </header>
      <div className={`menu${open ? " open" : ""}`} id="menu" hidden={!open}>
        {/* a wide screen shows the header links, so its menu holds only the rest; a narrow one lists every page */}
        {([["menu-in wide", MENU_WIDE, "More pages"], ["menu-in full", GROUPS, "All pages"]] as const).map(([cls, groups, label]) => (
          <nav key={cls} className={cls} aria-label={label}>
            {groups.map((g) => (
              <div key={g.title}>
                <span className="mono">{g.title}</span>
                <ul>
                  {g.links.map((l) => (
                    <li key={l.href}><Link href={l.href} prefetch className={on(path, l.href) ? "on" : undefined} onClick={() => setOpen(false)}>{l.label}</Link></li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
        ))}
      </div>
    </>
  );
}
