"use client";
import { useEffect, useRef, useState } from "react";
import { useLive } from "@/components/Live";
import { rate } from "@/lib/format";

export const CHAPTERS = [
  ["floating", "Floating"],
  ["lock", "Lock"],
  ["earn", "Earn"],
  ["caps", "Caps"],
  ["underneath", "Underneath"],
  ["liquidity", "Liquidity"],
  ["builders", "Builders"],
  ["token", "Token"],
] as const;

/** The chapter index beside the text: where you are, how far through, and the live rate. */
export function Rail() {
  const { board } = useLive();
  const top = board.rows[0] ?? null;
  const [cur, setCur] = useState("");
  const [p, setP] = useState(0);
  const ol = useRef<HTMLOListElement>(null);

  useEffect(() => {
    let tick = false;
    const secs = CHAPTERS.map(([id]) => document.getElementById(id)).filter((s): s is HTMLElement => !!s);
    const read = () => {
      tick = false;
      const vh = window.innerHeight;
      let at = "";
      for (const s of secs) if (s.getBoundingClientRect().top < vh * 0.42) at = s.id;
      setCur(at);
      const first = secs[0]?.offsetTop ?? 0;
      const end = document.documentElement.scrollHeight - vh;
      setP(Math.max(0, Math.min(1, (window.scrollY - first + vh * 0.4) / (end - first + vh * 0.4))));
    };
    const onScroll = () => {
      if (!tick) {
        tick = true;
        requestAnimationFrame(read);
      }
    };
    // the first read waits for the page to be on screen, so arriving here never stalls on a layout pass
    const first = requestAnimationFrame(() => requestAnimationFrame(read));
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(first);
      window.removeEventListener("scroll", onScroll);
    };
  }, []);

  // on a phone the index is a strip under the header: keep the open chapter in view
  useEffect(() => {
    const list = ol.current;
    if (!list || window.innerWidth > 820) return;
    const a = cur ? list.querySelector<HTMLElement>(`a[data-ch="${cur}"]`) : null;
    const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    list.scrollTo({ left: a ? a.offsetLeft - list.offsetLeft - 16 : 0, behavior: smooth ? "smooth" : "auto" });
  }, [cur]);

  return (
    <aside className="rail" aria-label="Chapters">
      <span className="mono">In this issue</span>
      <ol ref={ol}>
        {CHAPTERS.map(([id, name], i) => (
          <li key={id}><a href={`#${id}`} data-ch={id} className={cur === id ? "on" : undefined}><span className="n">{String(i + 1).padStart(2, "0")}</span>{name}</a></li>
        ))}
      </ol>
      <div className="prog"><i style={{ ["--p" as string]: p.toFixed(3) }}></i></div>
      {top ? <div className="now">{rate(top.borrowApr)}%<small>Borrow rate now, per annum</small></div> : null}
    </aside>
  );
}
