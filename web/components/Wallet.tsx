"use client";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { CHAIN_HEX, connect as connectWallet, ensureChain, injected, type Eip1193 } from "@/lib/chain";
import { shortAddr } from "@/lib/format";

interface WalletValue {
  address: `0x${string}` | null;
  chainOk: boolean;
  provider: Eip1193 | null;
  error: string | null;
  connect(): Promise<void>;
  switchChain(): Promise<void>;
  disconnect(): void;
}

const Ctx = createContext<WalletValue>({ address: null, chainOk: false, provider: null, error: null, connect: async () => {}, switchChain: async () => {}, disconnect: () => {} });
export const useWallet = () => useContext(Ctx);

const REMEMBER = "annum-wallet";

export function WalletProvider({ children }: { children: ReactNode }) {
  const [address, setAddress] = useState<`0x${string}` | null>(null);
  const [chainOk, setChainOk] = useState(false);
  const [provider, setProvider] = useState<Eip1193 | null>(null);
  const [error, setError] = useState<string | null>(null);

  // The page never touches the wallet on load for a visitor who has not connected here: some wallets open a window
  // on any request. Only after a visitor has pressed Connect once (remembered in this browser) does a reload
  // reconnect quietly.
  useEffect(() => {
    let remembered = false;
    try {
      remembered = localStorage.getItem(REMEMBER) === "1";
    } catch {}
    if (!remembered) return;
    const p = injected();
    if (!p) return;
    let alive = true;
    const onAccounts = (a: unknown) => setAddress(((a as string[])?.[0] as `0x${string}`) ?? null);
    const onChain = (c: unknown) => setChainOk(String(c).toLowerCase() === CHAIN_HEX);
    p.request({ method: "eth_accounts" })
      .then((a) => {
        if (!alive) return;
        const list = a as string[];
        if (list?.[0]) {
          setProvider(p);
          setAddress(list[0] as `0x${string}`);
          return p.request({ method: "eth_chainId" }).then((c) => {
            if (alive) onChain(c);
          });
        }
      })
      .catch(() => {});
    p.on?.("accountsChanged", onAccounts);
    p.on?.("chainChanged", onChain);
    return () => {
      alive = false;
      p.removeListener?.("accountsChanged", onAccounts);
      p.removeListener?.("chainChanged", onChain);
    };
  }, []);

  const connect = useCallback(async () => {
    setError(null);
    const r = await connectWallet();
    if (r.kind === "connected") {
      try {
        localStorage.setItem(REMEMBER, "1");
      } catch {}
      setProvider(injected());
      setAddress(r.address);
      setChainOk(r.chainOk);
    } else if (r.kind === "error") setError(r.message);
  }, []);

  const switchChain = useCallback(async () => {
    const p = injected();
    if (!p) return;
    setChainOk(await ensureChain(p).catch(() => false));
  }, []);

  const disconnect = useCallback(() => {
    try {
      localStorage.removeItem(REMEMBER);
    } catch {}
    setAddress(null);
    setProvider(null);
  }, []);

  return <Ctx.Provider value={{ address, chainOk, provider, error, connect, switchChain, disconnect }}>{children}</Ctx.Provider>;
}

/** The wallet button. Three states: connect, wrong network, connected (press to disconnect). */
export function ConnectButton({ primary = false }: { primary?: boolean }) {
  const w = useWallet();
  const cls = primary ? "cta pri" : "cta";
  if (w.address && !w.chainOk) {
    return <button className={cls} onClick={w.switchChain} data-wallet="switch">Switch to Robinhood Chain</button>;
  }
  if (w.address) {
    return <button className="cta" onClick={w.disconnect} title="Disconnect" data-wallet="connected"><span className="live-dot" aria-hidden="true"></span>{shortAddr(w.address)}</button>;
  }
  return (
    <>
      <button className={cls} onClick={w.connect} data-wallet="connect">Connect wallet</button>
      {w.error ? <p className="err" role="alert">{w.error}</p> : null}
    </>
  );
}
