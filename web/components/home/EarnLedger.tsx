"use client";
import { useState } from "react";
import { interestFor } from "annum-sdk";
import { useLive } from "@/components/Live";
import { dateLong, rate, usdg } from "@/lib/format";
import { TERM_DAYS } from "@/lib/site";

const DEPOSIT = 100_000_000_000n;

/** Chapter three's ledger: one deposit, a term, and what Morpho's live supply rate would make of it. */
export function EarnLedger({ now }: { now: number }) {
  const { board } = useLive();
  const top = board.rows[0] ?? null;
  const [term, setTerm] = useState(90);
  const interest = top ? interestFor(DEPOSIT, BigInt(top.supplyApr), BigInt(term) * 86_400n) : null;

  return (
    <div className="ledger">
      <div className="row"><span>Deposit</span><span>{usdg(DEPOSIT)} USDG</span></div>
      <div className="row">
        <span>Term</span>
        <span className="opt" id="earn-opt" role="group" aria-label="Deposit term in days">
          {TERM_DAYS.map((d) => (
            <button key={d} className={d === term ? "on" : undefined} aria-pressed={d === term} onClick={() => setTerm(d)}>{d} d</button>
          ))}
        </span>
      </div>
      <div className="row"><span>Supply rate now</span><span>{top ? `${rate(top.supplyApr)}% per annum` : "n/a"}</span></div>
      <div className="row"><span>6 hour average</span><span>{top ? `${rate(top.avgSupplyApr)}% per annum` : "n/a"}</span></div>
      <div className="get">
        <span className="mono mute">At today&apos;s rate, on {dateLong(now + term * 86_400)}</span>
        <div className="v"><span id="e-get" key={term} className="flick">{interest === null ? "n/a" : usdg(DEPOSIT + interest)}</span><small>USDG</small></div>
        <p className="get-n">An estimate, because the rate floats. A fixed rate turns it into an exact figure, and opens when the contracts are live.</p>
      </div>
    </div>
  );
}
