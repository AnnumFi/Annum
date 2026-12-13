"use client";
import { useState } from "react";
import { initialMargin, interestFor } from "annum-sdk";
import { useLive } from "@/components/Live";
import { dateShort, parseAmount, rate, usdg } from "@/lib/format";
import { TERM_DAYS } from "@/lib/site";

const fmt = (digits: string) => (digits ? Number(digits).toLocaleString("en-US") : "");

/** The editable sentence: a loan size and a term, answered with Morpho's live rate on the largest market. The
 *  arithmetic is the SDK's, the same integers the contracts compute. */
export function Sentence({ now }: { now: number }) {
  const { board } = useLive();
  const top = board.rows[0] ?? null;
  const [text, setText] = useState("25,000");
  const [term, setTerm] = useState(30);
  const [flick, setFlick] = useState(0);

  const notional = parseAmount(text) ?? 0n;
  const seconds = BigInt(term) * 86_400n;
  const cost = top ? interestFor(notional, BigInt(top.borrowApr), seconds) : null;
  const margin = initialMargin(notional, seconds);

  return (
    <>
      <div className="sent rv" style={{ ["--i" as string]: 2 }}>
        I borrow{" "}
        <input
          id="amt"
          inputMode="numeric"
          value={text}
          aria-label="Loan size in USDG"
          autoComplete="off"
          style={{ width: `${Math.max(2.2, text.length * 0.56 + 0.5)}em` }}
          onChange={(e) => setText(fmt(e.target.value.replace(/[^\d]/g, "").slice(0, 9)))}
          onBlur={() => {
            if (!text) setText("25,000");
          }}
        />{" "}
        USDG on Morpho and want it fixed for{" "}
        <span className="opt" id="term-opt" role="group" aria-label="Term in days">
          {TERM_DAYS.map((d, i) => (
            <span key={d} style={{ display: "contents" }}>
              {i ? <i>/</i> : null}
              <button className={d === term ? "on" : undefined} aria-pressed={d === term} onClick={() => { setTerm(d); setFlick((f) => f + 1); }}>{d}</button>
            </span>
          ))}
        </span>{" "}
        days.
      </div>
      <p className="hint mono rv" style={{ ["--i" as string]: 3 }}>Type an amount. Pick a term.</p>

      <div className="ans rv" aria-live="polite">
        <div>
          <span className="mono">Morpho rate now</span>
          <div className="v"><span id="a-rate">{top ? rate(top.borrowApr) : "n/a"}</span>{top ? "%" : ""}<small>p.a.</small></div>
          <p className="s">{top ? `The 6 hour average is ${rate(top.avgBorrowApr)}%. A lock is priced against the average, so one large borrow cannot move it.` : "The rate board is not answering right now."}</p>
        </div>
        <div>
          <span className="mono">The term at today&apos;s rate</span>
          <div className="v"><span id="a-cost" key={flick} className="flick">{cost === null ? "n/a" : usdg(cost)}</span><small>USDG</small></div>
          <p className="s">Only if the rate never moved, and it will. A lock replaces this guess with a figure you know on day one.</p>
        </div>
        <div>
          <span className="mono">A lock would end</span>
          <div className="v" id="a-end">{dateShort(now + term * 86_400)}</div>
          <p className="s">Margin to open: {usdg(margin)} USDG, held in the lock until it ends. Locked rates open when the contracts are live.</p>
        </div>
      </div>
    </>
  );
}
