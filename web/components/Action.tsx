"use client";
import { useState } from "react";
import type { Tx } from "annum-sdk";
import { sendAll, txError, EXPLORER_TX } from "@/lib/chain";
import { NOT_LIVE } from "@/lib/site";
import { useLive } from "./Live";
import { useWallet } from "./Wallet";

/** One contract action. Before deployment, or while there is a reason it cannot run, the button is disabled and
 *  says why in a short plain line. Once live it asks for a wallet, prepares the unsigned transactions and hands
 *  them to the wallet to sign and send. */
export function Action({ label, prepare, reason, needsDeploy = true }: { label: string; prepare?: (wallet: `0x${string}`) => Promise<Tx[]>; reason?: string | null; needsDeploy?: boolean }) {
  const { deployed } = useLive();
  const w = useWallet();
  const [step, setStep] = useState<string | null>(null);
  const [done, setDone] = useState<string[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const why = needsDeploy && !deployed ? NOT_LIVE : reason || (!prepare ? NOT_LIVE : null);
  if (why) {
    return (
      <div className="act">
        <button className="cta pri" disabled aria-disabled="true">{label}</button>
        <p className="act-why">{why}.</p>
      </div>
    );
  }
  if (!w.address) {
    return (
      <div className="act">
        <button className="cta pri" onClick={w.connect} data-wallet="connect">Connect wallet</button>
        <p className="act-why">{w.error ?? `Then: ${label.toLowerCase()}.`}</p>
      </div>
    );
  }
  if (!w.chainOk) {
    return (
      <div className="act">
        <button className="cta pri" onClick={w.switchChain}>Switch to Robinhood Chain</button>
        <p className="act-why">Annum runs on Robinhood Chain only.</p>
      </div>
    );
  }
  const run = async () => {
    if (!w.provider || !w.address || !prepare) return;
    setBusy(true);
    setErr(null);
    setDone(null);
    try {
      setStep("Preparing.");
      const txs = await prepare(w.address);
      setDone(await sendAll(w.provider, w.address, txs, setStep));
      setStep(null);
    } catch (e) {
      setStep(null);
      setErr(txError(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="act">
      <button className="cta pri" onClick={run} disabled={busy}>{label}</button>
      {step ? <p className="act-why" aria-live="polite">{step}</p> : null}
      {err ? <p className="err" role="alert">{err}</p> : null}
      {done ? <p className="act-why">Done. {done.map((h, i) => <a key={h} className="lnk" href={EXPLORER_TX + h} target="_blank" rel="noopener noreferrer">Transaction {i + 1}</a>)}</p> : null}
    </div>
  );
}
