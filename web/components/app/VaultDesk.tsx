"use client";
import { useState } from "react";
import { Action } from "@/components/Action";
import { annum } from "@/lib/client";
import { parseAmount } from "@/lib/format";
import { Amount, Row } from "./Fields";

/** Deposit USDG into a liquidity vault. Before a vault exists the button says so. */
export function VaultDesk({ vault }: { vault: string | null }) {
  const [text, setText] = useState("10,000");
  const amount = parseAmount(text);
  return (
    <div className="desk">
      <div className="form">
        <span className="mono hd2">Provide liquidity</span>
        <Amount label="Deposit" value={text} onChange={setText} help="USDG in, vault shares out. Shares are redeemed for USDG from what is free in the vault." />
        <Action
          label="Deposit into the vault"
          reason={!vault ? "Opens when the vault is deployed" : !amount || amount === 0n ? "Enter a deposit" : null}
          prepare={(wallet) => annum().prepareVaultDeposit(vault as `0x${string}`, amount ?? 0n, wallet)}
        />
      </div>
      <div className="quote">
        <span className="mono hd2">What the vault does with it</span>
        <div className="ledger">
          <Row k="Spread across">Up to nine rate pools</Row>
          <Row k="Kept idle for withdrawals">10% to start, never under 2%</Row>
          <Row k="Takes in">Swap fees and cap premiums</Row>
          <Row k="Also takes">The pools&apos; side of every swap</Row>
        </div>
      </div>
    </div>
  );
}
