"use client";
import { ConnectButton, useWallet } from "@/components/Wallet";
import { SeriesHoldings } from "./SeriesHoldings";

/** The connected wallet's Principal and Yield, with its actions. */
export function YourSeries() {
  const w = useWallet();
  if (!w.address) {
    return (
      <div className="empty">
        <span className="mono">Your series</span>
        <div>
          <p className="empty-t">Connect a wallet to see its Principal and Yield, claim interest, recombine or redeem.</p>
          <div className="act"><ConnectButton primary /></div>
        </div>
      </div>
    );
  }
  return <SeriesHoldings address={w.address.toLowerCase()} own />;
}
