"use client";
import Link from "next/link";
import { useState } from "react";
import { useLive } from "@/components/Live";
import { rate } from "@/lib/format";

type Key = "now" | "avg" | "week" | "month";
const LABEL: Record<Key, string> = { now: "Borrow rate now", avg: "6 hour average", week: "Paid, past week", month: "Paid, past month" };
const SHORT: Record<Key, string> = { now: "Now", avg: "6 h avg", week: "Past week", month: "Past month" };

/** The first screen: headline left, the photograph alone on the right, and the live Morpho borrow rate as the page's
 *  first figure. */
export function Hero({ now }: { now: number }) {
  const { board } = useLive();
  const top = board.rows[0] ?? null;
  const [key, setKey] = useState<Key>("now");
  const values: Record<Key, string | null> = top ? { now: top.borrowApr, avg: top.avgBorrowApr, week: top.realized.week, month: top.realized.month } : { now: null, avg: null, week: null, month: null };

  return (
    <section className="hero">
      <div className="photo">
        {/*
          HERO PICTURE SLOTS. Two portrait photos, one per edition; they crossfade with the theme toggle.
          To swap: replace public/hero-night.jpg (night) and public/hero-day.jpg (day). Portrait 2:3 or 4:5, at least
          1200 x 1800. Keep the top 15% and bottom 20% calm (header and caption sit there). The focus point is
          object-position on #hero-image-night / #hero-image-day in globals.css. public/haze-night.jpg and
          public/haze-day.jpg are heavily blurred copies of the same two photos: regenerate them with the photos.
        */}
        <img id="hero-image-night" className="night" src="/hero-night.jpg" alt="Three glass towers seen from the street at night, edges lit silver against a black sky" />
        <img id="hero-image-day" className="day" src="/hero-day.jpg" alt="Three glass towers seen from the street, meeting under a grey sky" />
        <div className="curtain"></div>
      </div>

      <div className="col">
        <div className="mast mono seq d1"><span>Vol. 01 &nbsp;No. {String(new Date(now * 1000).getUTCMonth() + 1).padStart(2, "0")}</span></div>
        <h1><span className="ln"><span>A rate that</span></span><span className="ln"><span><em>holds still.</em></span></span></h1>
        <p className="deck seq d2">Borrowing and lending rates on Morpho move with every block. Annum fixes yours for <b>7, 30, 90 or 180 days</b>, without moving your loan. One number, quoted per annum.</p>
        <div className="ctas seq d3"><Link className="cta pri" href="/lock">Lock your rate <i>&rarr;</i></Link><Link className="cta" href="/earn">Earn a fixed rate</Link></div>

        <div className="fig seq d3">
          {top ? (
            <>
              <div className="fig-lab mono"><span>Fig. 1 &nbsp;/&nbsp; {LABEL[key]}, live</span><span>USDG</span></div>
              <div className="fig-num" aria-live="polite"><span id="fig-rate" key={key} className="flick">{rate(values[key])}</span><span className="pct">%</span><span className="pa">per annum</span></div>
              <div className="terms">
                {(Object.keys(SHORT) as Key[]).map((k) => (
                  <button key={k} className={k === key ? "on" : undefined} onClick={() => setKey(k)} disabled={values[k] === null} aria-pressed={k === key}>
                    <span className="mono">{SHORT[k]}{k === "now" ? <sup>1</sup> : null}</span>
                    <span className="v">{rate(values[k])}</span>
                  </button>
                ))}
              </div>
              <div className="foot1">
                <span><sup style={{ margin: "0 .3em 0 0" }}>1</sup>The borrow rate on Morpho&apos;s largest USDG market ({top.collateral.symbol ?? "unnamed"} collateral), read on chain. It will have moved by the time you finish this line.</span>
              </div>
            </>
          ) : (
            <>
              <div className="fig-lab mono"><span>Fig. 1 &nbsp;/&nbsp; Borrow rate, live</span><span>USDG</span></div>
              <p className="fig-off">The rate board is not answering right now. The figures return as soon as it does.</p>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
