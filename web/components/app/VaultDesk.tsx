"use client";
import { useState } from "react";
import { Action } from "@/components/Action";
import { WalletStep } from "@/components/Wallet";
import { annum } from "@/lib/client";
import { parseAmount } from "@/lib/format";
import { Amount, Field, Row } from "./Fields";

/** Deposit USDG into a liquidity vault, one per market. Before a vault exists the button says so. */
export function VaultDesk({ vaults }: { vaults: { vault: string; name: string }[] }) {
  const [text, setText] = useState("10,000");
  const [picked, setPicked] = useState<string | null>(null);
  const vault = vaults.find((v) => v.vault === picked)?.vault ?? vaults[0]?.vault ?? null;
  const amount = parseAmount(text);
  return (
    <div className="desk">
      <div className="form">
        <WalletStep why="Your USDG comes from it and the vault shares go back to it. Nothing moves until you confirm in your wallet." />
          <span className="mono hd2"><b>2</b>Provide liquidity</span>
        {vaults.length > 1 ? (
          <Field label="Vault" help="Each market has its own vault, spread across that market's pools for every term.">
            <select value={vault ?? ""} onChange={(e) => setPicked(e.target.value)} aria-label="Vault">
              {vaults.map((v) => <option key={v.vault} value={v.vault}>{v.name}</option>)}
            </select>
            <span className="mono" aria-hidden="true">&darr;</span>
          </Field>
        ) : null}
        <Amount label="Deposit" value={text} onChange={setText} help="USDG in, vault shares out. Shares are redeemed for USDG from what is free in the vault." />
        <Action
            step="Confirm"
          label="Deposit into the vault"
          reason={!vault ? "Opens when the vault is deployed" : !amount || amount === 0n ? "Enter a deposit" : null}
          prepare={(wallet) => annum().prepareVaultDeposit(vault as `0x${string}`, amount ?? 0n, wallet)}
        />
      </div>
      <div className="quote">
        <span className="mono hd2">What the vault does with it</span>
        <div className="ledger">
          <Row k="Spread across">Its market&apos;s eight pools: 7, 30, 90 and 180 days, both sides</Row>
          <Row k="Kept idle for withdrawals">10% to start, never under 2%</Row>
          <Row k="Takes in">Swap fees and cap premiums</Row>
          <Row k="Also takes">The pools&apos; side of every swap</Row>
        </div>
      </div>
    </div>
  );
}
