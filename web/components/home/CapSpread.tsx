"use client";
import { useId, useState } from "react";
import { capPrice, DEFAULT_CAP_VOL } from "annum-sdk";
import { useLive } from "@/components/Live";
import { rate, usdg } from "@/lib/format";
import { frame, linePath, yOf } from "@/lib/series";

const NOTIONAL = 25_000_000_000n;
const TERM = 30n * 86_400n;
const HALF = 5n * 10n ** 15n;

/** Three caps above the live average: the next half point, half a point above that, and a point more. */
function strikes(avg: bigint): bigint[] {
  const next = (avg / HALF + 1n) * HALF;
  return [next, next + HALF, next + 3n * HALF];
}

/** Chapter four: a cap drawn over the last ninety days of the real borrow rate, and what the cap contract's own
 *  formula makes of three strikes today. */
export function CapSpread({ series, symbol }: { series: number[]; symbol: string | null }) {
  const { board } = useLive();
  const top = board.rows[0] ?? null;
  const clip = useId();
  const [pick, setPick] = useState(1);
  const opts = top ? strikes(BigInt(top.avgBorrowApr)) : [];
  const strike = opts[pick] ?? null;
  const strikePct = strike === null ? null : Number(strike / 10n ** 12n) / 1e4;
  const f = frame(series, strikePct === null ? [] : [strikePct]);
  const d = linePath(series, f);
  const y = strikePct === null ? 0 : yOf(strikePct, f);

  return (
    <>
      <div className="caps-t">
        <div className="caps-w rv">Pay once.<br /><em>Never above</em></div>
        <div className="caps-n rv" style={{ ["--i" as string]: 1 }}><span id="cap-n" key={pick} className="flick">{strike === null ? "n/a" : rate(strike)}</span><small>% per<br />annum</small></div>
      </div>
      <figure className="capfig rv">
        {d ? (
          <div className="plot">
            <svg className="wipe" viewBox="0 0 1000 200" preserveAspectRatio="none" aria-hidden="true">
              <defs><clipPath id={clip}><rect x="0" y={y} width="1000" height={Math.max(0, 200 - y)} /></clipPath></defs>
              <path className="c-over" d={d} />
              <path className="c-under" d={d} clipPath={`url(#${clip})`} />
              {strike !== null ? <path className="c-ceil" d={`M0 ${y} L1000 ${y}`} /> : null}
            </svg>
            {strike !== null ? <span className="trace-tag" style={{ top: `${(y / 200) * 100}%` }}>{rate(strike)} cap</span> : null}
          </div>
        ) : null}
        <p className="figcap"><b>Fig. 5</b>{d ? `The last ninety days of the borrow rate on the ${symbol ?? "largest"} market, against a cap. Over your number, the dotted part is paid for you, up to 25 points above it. Under it, you keep the lower rate.` : "When floating goes over your number, the part above it is paid for you, up to 25 points above it. Under it, you keep the lower rate."}</p>
      </figure>
      <div className="caps-g rv">
        <div><h3>Pick a number.</h3><p>The highest rate you are willing to pay on your Morpho loan, for 7, 30, 90 or 180 days.</p></div>
        <div><h3>Pay once.</h3><p>One premium, up front. No margin, no top ups, nothing else to watch.</p></div>
        <div><h3>Keep the lows.</h3><p>If rates fall you pay the lower floating rate. A cap can pay you. It never asks you for more.</p></div>
        <div>
          <span className="mono" style={{ color: "var(--inv-mute)" }}>By the cap formula, 25,000 USDG for 30 days</span>
          {top ? (
            <ul className="prem" id="prem" style={{ marginTop: 10 }}>
              {opts.map((s, i) => (
                <li key={s.toString()} className={i === pick ? "on" : undefined}>
                  <button onClick={() => setPick(i)} aria-pressed={i === pick}><span>Cap at {rate(s)}%</span><span>{usdg(capPrice(NOTIONAL, BigInt(top.avgBorrowApr), s, DEFAULT_CAP_VOL, TERM).premium)} USDG</span></button>
                </li>
              ))}
            </ul>
          ) : null}
          <p className="figcap">The cap contract&apos;s formula on today&apos;s 6 hour average. Not a price anyone can buy at yet: caps open when the contracts are live.</p>
        </div>
      </div>
    </>
  );
}
