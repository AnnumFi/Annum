"use client";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useRef } from "react";

/** The fade between pages: the page you leave fades out the moment you click (0.16 s), then the next one, already
 *  loaded ahead, fades in (0.38 s).
 *  Only the page's opacity moves, which the graphics card does on its own, so a switch never freezes a frame (the
 *  browser's page snapshots did, on a long page). Reduced motion: pages simply swap. */
export function PageFade() {
  const path = usePathname();
  const router = useRouter();
  const first = useRef(true);

  // the new page fades in; the first load has the hero's own opening instead
  useLayoutEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const main = document.getElementById("main");
    if (!main || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    main.classList.remove("pg-leave");
    main.classList.add("pg-enter");
    const done = () => main.classList.remove("pg-enter");
    main.addEventListener("animationend", done, { once: true });
    const safety = setTimeout(done, 900);
    return () => clearTimeout(safety);
  }, [path]);

  // the page you leave fades out on the click itself; the switch happens once it has faded
  useEffect(() => {
    let back = 0;
    let go = 0;
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target === "_blank" || a.hasAttribute("download")) return;
      const to = new URL(a.href, location.href);
      if (to.origin !== location.origin || to.pathname === location.pathname) return;
      if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      const main = document.getElementById("main");
      if (!main) return;
      e.preventDefault();
      main.classList.remove("pg-enter");
      main.classList.add("pg-leave");
      const href = to.pathname + to.search + to.hash;
      clearTimeout(go);
      go = window.setTimeout(() => router.push(href), 160);
      // if the page somehow never changes, it comes back
      clearTimeout(back);
      back = window.setTimeout(() => main.classList.remove("pg-leave"), 1600);
    };
    document.addEventListener("click", onClick, true);
    return () => {
      document.removeEventListener("click", onClick, true);
      clearTimeout(back);
      clearTimeout(go);
    };
  }, [router]);

  return null;
}
