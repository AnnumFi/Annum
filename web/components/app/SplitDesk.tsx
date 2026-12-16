"use client";
import { useMemo, useState } from "react";
import { seriesDate, seriesSchedule } from "annum-sdk";
import { Action } from "@/components/Action";
import { WalletStep } from "@/components/Wallet";
import { useLive } from "@/components/Live";
import { annum, useEngine } from "@/lib/client";
import { dateLong, parseAmount, pct, plainReason, usdg } from "@/lib/format";
import { seriesName, sourceText } from "@/lib/split";
import { NOT_LIVE } from "@/lib/site";
import type { SeriesList, SplitQuote } from "@/lib/types";
import { Amount, Field, Row } from "./Fields";

/** Split a Morpho USDG deposit into Principal and Yield of one series. */
export function SplitDesk({ initial, initialSeries, now }: { initial: SeriesList; initialSeries: string | null; now: number }) {
  const { board } = useLive();
  const live = useEngine<SeriesList>("/series", 30_000);
  const list = live.data ?? initial;
  const open = useMemo(() => list.series.filter((s) => !s.matured), [list]);
  const order = useMemo(() => new Map(board.rows.map((r, i) => [r.id, i])), [board]);
  const sorted = useMemo(() => [...open].sort((a, b) => (order.get(a.market) ?? 99) - (order.get(b.market) ?? 99) || a.maturity - b.maturity), [open, order]);
  const [picked, setPicked] = useState(initialSeries);
  // a "Split" link in the series list names another series while this desk stays on screen: follow it
  const [named, setNamed] = useState(initialSeries);
  if (named !== initialSeries) {
    setNamed(initialSeries);
    if (initialSeries) setPicked(initialSeries);
  }
  const [text, setText] = useState("10,000");

  const s = sorted.find((x) => x.address === picked) ?? sorted[0] ?? null;
  const row = s ? board.rows.find((r) => r.id === s.market) ?? null : null;
  const amount = parseAmount(text);
  const q = useEngine<SplitQuote>(s && amount && amount > 0n ? `/quote/split?series=${s.address}&amount=${amount}` : null, 20_000);
  const quote = q.data;
  const end = s ? dateLong(s.maturity) : null;
  const schedule = list.schedule.length ? list.schedule : seriesSchedule(now);

  let reason: string | null = null;
  if (!list.deployed) reason = NOT_LIVE;
  else if (!s) reason = "No series is open yet. The keeper creates each one as it comes due";
  else if (!amount || amount === 0n) reason = "Enter an amount";
  else if (!quote) reason = q.failed ? "The quote is not answering right now" : "Reading the quote";
  else if (!quote.available) reason = plainReason(quote.reason);

  return (
    <div className="desk">
      <div className="form">
        <WalletStep why="Your USDG comes from it and both halves go back to it. Nothing moves until you confirm in your wallet." />
        <span className="mono hd2"><b>2</b>Your split</span>
        <Field label="Series" help={list.deployed ? `${open.length} open series, one for each month-end and quarter-end ahead on every listed market.` : `The first series end on ${schedule.slice(0, 3).map((t) => seriesDate(t)).join(", ")} and the quarter-ends after. They open when the contracts are live.`}>
          <select value={s?.address ?? ""} onChange={(e) => setPicked(e.target.value)} disabled={!sorted.length} aria-label="Series">
            {sorted.length ? null : <option value="">No series to show</option>}
            {sorted.map((x) => (
              <option key={x.address} value={x.address}>{seriesName(x)}{x.kind === "quarterly" ? ", quarterly" : ""}</option>
            ))}
          </select>
          <span className="mono" aria-hidden="true">&darr;</span>
        </Field>
        <Amount label="Deposit" value={text} onChange={setText} help="Goes into the series' Morpho market as one deposit. You get the same amount of Principal and of Yield." />
        <Action
          key={s?.address ?? "none"}
          step="Split it"
          label="Split into Principal and Yield"
          needsDeploy={false}
          reason={reason}
          prepare={(wallet) => {
            if (!s || !quote?.available || !amount) throw new Error("no quote");
            return annum().prepareSplit({ series: s.address, amount, wallet });
          }}
        />
      </div>

      <div className="quote" aria-live="polite">
        <span className="mono hd2">{s ? seriesName(s) : "Quote"}</span>
        <div className="ledger">
          <Row k="Morpho supply rate now">{pct(row?.supplyApr)}</Row>
          <Row k="Implied fixed rate" off={!s?.implied.ready}>{s?.implied.ready ? pct(quote?.impliedRate ?? s.implied.rate) : list.deployed ? "Not ready yet" : NOT_LIVE}</Row>
          <Row k="Where it comes from" off>{sourceText(quote?.impliedSource ?? s?.implied.source)}</Row>
          <Row k="Principal you get" off={!quote?.available}>{quote?.available ? `${usdg(quote.minted)} PT` : "The deposit, to a unit"}</Row>
          <Row k="Yield you get" off={!quote?.available}>{quote?.available ? `${usdg(quote.minted)} YT` : "The same amount"}</Row>
          <Row k="Principal is worth today" off={!quote?.principalValue}>{quote?.principalValue ? `${usdg(quote.principalValue)} USDG` : "At the implied rate, once there is one"}</Row>
          <Row k="Recombine">Both halves back into USDG, any time</Row>
        </div>
        <div className="get">
          <span className="mono mute">{end ? `Your Principal redeems on ${end} for` : "Your Principal redeems at maturity for"}</span>
          <div className="v">{quote?.available ? usdg(quote.minted) : amount ? usdg(amount) : "n/a"}<small>USDG</small></div>
          <p className="get-n">
            One USDG a unit, whatever Morpho&apos;s rate does on the way. The Yield collects every unit of the floating interest until then and you can claim it any day.
            {quote?.expectedInterest && quote.impliedRate ? ` If Morpho's supply rate averages the implied ${pct(quote.impliedRate)}, that is about ${usdg(quote.expectedInterest)} USDG. An estimate, because the rate floats.` : ""}
          </p>
        </div>
      </div>
    </div>
  );
}
