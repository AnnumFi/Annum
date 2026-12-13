"use client";
import { usePathname } from "next/navigation";
import { useEffect } from "react";

/** The page's motion, as the design draws it: the first load opens the hero, and every chapter and section scrolls
 *  in once. Reduced motion is handled in the stylesheet (everything is simply shown). */
export function Motion() {
  const path = usePathname();

  useEffect(() => {
    const id = requestAnimationFrame(() => requestAnimationFrame(() => document.documentElement.classList.add("loaded")));
    return () => cancelAnimationFrame(id);
  }, []);

  useEffect(() => {
    if (!("IntersectionObserver" in window)) {
      document.querySelectorAll(".rv,.ch-top,.wipe").forEach((el) => el.classList.add("in"));
      return;
    }
    // 14% of the element on screen, or (for a section taller than the screen) a good part of the screen filled by it
    const io = new IntersectionObserver(
      (es) => {
        for (const e of es) {
          if (!e.isIntersecting) continue;
          const tall = e.rootBounds ? e.intersectionRect.height >= e.rootBounds.height * 0.25 : false;
          if (e.intersectionRatio < 0.14 && !tall) continue;
          e.target.classList.add("in");
          io.unobserve(e.target);
        }
      },
      { threshold: [0, 0.02, 0.05, 0.14, 0.3], rootMargin: "0px 0px -6% 0px" },
    );
    // a section is "in" once its top rule is on screen: that draws the rule, the figures and the plates
    const tops = new IntersectionObserver(
      (es) => {
        for (const e of es) {
          if (!e.isIntersecting) continue;
          e.target.parentElement?.classList.add("in");
          tops.unobserve(e.target);
        }
      },
      { threshold: 0.5 },
    );
    const seen = new WeakSet<Element>();
    const scan = () => {
      document.querySelectorAll<HTMLElement>(".rv:not(.in),.ch-top:not(.in),.wipe:not(.in)").forEach((el) => {
        if (seen.has(el)) return;
        seen.add(el);
        io.observe(el);
        if (el.classList.contains("ch-top")) tops.observe(el);
      });
    };
    scan();
    let queued = 0;
    const mo = new MutationObserver(() => {
      if (queued) return;
      queued = requestAnimationFrame(() => {
        queued = 0;
        scan();
      });
    });
    mo.observe(document.body, { childList: true, subtree: true });
    return () => {
      io.disconnect();
      tops.disconnect();
      mo.disconnect();
      if (queued) cancelAnimationFrame(queued);
    };
  }, [path]);

  return null;
}
