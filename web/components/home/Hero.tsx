"use client";
import Link from "next/link";
import { useState } from "react";
import { useLive } from "@/components/Live";
import { compact, dateLong, num, rate } from "@/lib/format";

type Key = "now" | "avg" | "week" | "month";
const LABEL: Record<Key, string> = { now: "Borrow rate now", avg: "6 hour average", week: "Paid, past week", month: "Paid, past month" };
const SHORT: Record<Key, string> = { now: "Now", avg: "6 h avg", week: "Past week", month: "Past month" };

/** The first screen: headline left, photograph right, and the live Morpho borrow rate as the page's first figure. */
export function Hero({ now }: { now: number }) {
  const { board } = useLive();
  const top = board.rows[0] ?? null;
  const [key, setKey] = useState<Key>("now");
  const lent = board.rows.reduce((s, r) => s + BigInt(r.borrowed), 0n);
  const values: Record<Key, string | null> = top ? { now: top.borrowApr, avg: top.avgBorrowApr, week: top.realized.week, month: top.realized.month } : { now: null, avg: null, week: null, month: null };
  const d = new Date(now * 1000);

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
        <img id="hero-image-night" className="night" src="/hero-night.jpg" alt="Towers at night seen from the street, windows lit against a dark sky" />
        <img id="hero-image-day" className="day" src="/hero-day.jpg" alt="An office tower by day, rising into white fog" />
        <div className="curtain"></div>
        <div className="spine mono seq d3">Annum Folio &nbsp;/&nbsp; The fixed rate issue</div>
        <div className="cap seq d4">
          <div>
            <div className="mono"><span className="live-dot"></span>Lent on Morpho USDG</div>
            <div className="big" id="hero-lent">{board.rows.length ? `$${compact(lent)}` : "n/a"}</div>
          </div>
          <div className="rt">
            <div className="mono"><span className="pl">Plate I &nbsp;/&nbsp; </span>Block</div>
            <div className="big" id="hero-block">{board.block ? num(board.block) : "n/a"}</div>
          </div>
        </div>
      </div>

      <div className="col">
        <div className="mast mono seq d1"><span>Vol. 01 &nbsp;No. {String(d.getUTCMonth() + 1).padStart(2, "0")}</span><span>Robinhood Chain</span><span>{dateLong(now)}</span></div>
        <h1><span className="ln"><span>A rate that</span></span><span className="ln"><span><em>holds still.</em></span></span></h1>
        <p className="deck seq d2">Borrowing and lending rates on Morpho move with every block. Annum fixes yours for <b>7, 30 or 90 days</b>, without moving your loan. One number, quoted per annum.</p>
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
