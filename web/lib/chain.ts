// Plain EIP-1193 wallet access, no wallet SDK. The injected provider is read at the moment of the tap, never during
// render, so the server's HTML never bakes in a guess about the visitor's device. The site only hands prepared,
// unsigned transactions to the visitor's wallet; it holds no key and sends nothing itself.
import { ADD_CHAIN_PARAMS, CHAIN_ID, EXPLORER, type Tx } from "annum-sdk";

export interface Eip1193 {
  request(args: { method: string; params?: unknown[] | object }): Promise<unknown>;
  on?(event: string, fn: (...a: unknown[]) => void): void;
  removeListener?(event: string, fn: (...a: unknown[]) => void): void;
}

export const CHAIN_HEX = "0x" + CHAIN_ID.toString(16);
export const EXPLORER_TX = EXPLORER + "/tx/";
export const EXPLORER_ADDRESS = EXPLORER + "/address/";

export function injected(): Eip1193 | null {
  if (typeof window === "undefined") return null;
  return ((window as unknown as { ethereum?: Eip1193 }).ethereum ?? null) as Eip1193 | null;
}

/** A phone: a coarse pointer AND a phone user agent. Coarse alone would catch a touchscreen laptop. */
export function isPhone(): boolean {
  if (typeof window === "undefined") return false;
  const coarse = window.matchMedia?.("(pointer: coarse)").matches ?? false;
  const ua = navigator.userAgent || "";
  return coarse && /Android|iPhone|iPod|Mobile|Windows Phone|webOS/i.test(ua);
}

/** The MetaMask app's in-app browser, opened on this exact page. */
export function metamaskDeepLink(loc: Pick<Location, "host" | "pathname" | "search" | "hash"> = window.location): string {
  return `https://metamask.app.link/dapp/${loc.host}${loc.pathname}${loc.search}${loc.hash}`;
}

export type ConnectResult = { kind: "connected"; address: `0x${string}`; chainOk: boolean } | { kind: "redirected" } | { kind: "error"; message: string };

/** Make sure the wallet is on Robinhood Chain, adding the network when the wallet does not know it. */
export async function ensureChain(p: Eip1193): Promise<boolean> {
  const id = (await p.request({ method: "eth_chainId" })) as string;
  if (id?.toLowerCase() === CHAIN_HEX) return true;
  try {
    await p.request({ method: "wallet_switchEthereumChain", params: [{ chainId: CHAIN_HEX }] });
    return true;
  } catch (e) {
    const err = e as { code?: number; message?: string; data?: { originalError?: { code?: number } } };
    const code = err?.code ?? err?.data?.originalError?.code;
    if (code === 4902 || /unrecognized|not added|unknown chain/i.test(String(err?.message))) {
      await p.request({ method: "wallet_addEthereumChain", params: [ADD_CHAIN_PARAMS] });
      return true;
    }
    return false;
  }
}

/** Called from a tap. With no wallet: a phone goes to the MetaMask app on this page, a desktop to the download. */
export async function connect(): Promise<ConnectResult> {
  const p = injected();
  if (!p) {
    if (isPhone()) {
      window.location.href = metamaskDeepLink();
      return { kind: "redirected" };
    }
    window.open("https://metamask.io/download/", "_blank", "noopener");
    return { kind: "redirected" };
  }
  try {
    const accounts = (await p.request({ method: "eth_requestAccounts" })) as string[];
    const address = accounts?.[0] as `0x${string}` | undefined;
    if (!address) return { kind: "error", message: "The wallet did not share an account." };
    const chainOk = await ensureChain(p).catch(() => false);
    return { kind: "connected", address, chainOk };
  } catch (e) {
    const code = (e as { code?: number })?.code;
    return { kind: "error", message: code === 4001 ? "The request was declined in the wallet." : "The wallet could not connect." };
  }
}

const hex = (v: bigint) => "0x" + v.toString(16);

/** Hand prepared transactions to the wallet one by one, in order, waiting for each to be mined. The wallet signs
 *  and sends; the site never does. */
export async function sendAll(p: Eip1193, account: `0x${string}`, txs: Tx[], onStep: (s: string) => void): Promise<string[]> {
  const hashes: string[] = [];
  for (const [i, t] of txs.entries()) {
    const n = txs.length > 1 ? `Step ${i + 1} of ${txs.length}. ` : "";
    onStep(`${n}Confirm in your wallet.`);
    const hash = (await p.request({ method: "eth_sendTransaction", params: [{ from: account, to: t.to, data: t.data, value: hex(t.value) }] })) as string;
    onStep(`${n}Waiting for Robinhood Chain.`);
    let mined: { status?: string } | null = null;
    for (let k = 0; k < 90 && !mined; k++) {
      await new Promise((r) => setTimeout(r, 1500));
      mined = (await p.request({ method: "eth_getTransactionReceipt", params: [hash] }).catch(() => null)) as { status?: string } | null;
    }
    if (!mined) throw new Error("The transaction was sent but is not confirmed yet. Check your wallet.");
    if (mined.status !== "0x1") throw new Error("The transaction failed on chain. Nothing was changed.");
    hashes.push(hash);
  }
  return hashes;
}

export function txError(e: unknown): string {
  const m = String((e as { shortMessage?: string })?.shortMessage || (e as Error)?.message || e);
  if (/user rejected|denied|4001/i.test(m)) return "The transaction was declined in the wallet.";
  if (/insufficient funds/i.test(m)) return "Not enough ETH for gas.";
  if (/not deployed/i.test(m)) return "Annum's contracts are not live yet.";
  return m.replace(/https?:\/\/\S+/g, "").slice(0, 180);
}
