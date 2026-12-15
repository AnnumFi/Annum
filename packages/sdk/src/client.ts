// The Annum client: everything the engine serves, direct reads from the chain, and unsigned transactions for every
// action (the caller's wallet signs them). Read-only and keyless.
import { encodeFunctionData, maxUint256, type PublicClient } from "viem";
import { createPublicClient, http } from "viem";
import { robinhoodChain, PUBLIC_RPC, CHAIN_ID } from "./chain.js";
import { USDG, MORPHO } from "./addresses.js";
import { Erc20Abi } from "./abis.js";
import { AnnumSwapsAbi, AnnumCapsAbi, AnnumOrdersAbi, AnnumVaultAbi } from "./annum-abis.js";
import { readRate } from "./rates.js";
import { readLoans } from "./loans.js";
import { poolId, termDays, type Side } from "./terms.js";
import type { MarketParams } from "./morpho.js";

export interface AnnumAddresses {
  timelock: `0x${string}` | null;
  rates: `0x${string}` | null;
  margin: `0x${string}` | null;
  pools: `0x${string}` | null;
  swaps: `0x${string}` | null;
  caps: `0x${string}` | null;
  orders: `0x${string}` | null;
  lens: `0x${string}` | null;
  splitter: `0x${string}` | null;
  burnPot: `0x${string}` | null;
  vaults: `0x${string}`[];
  feeds: `0x${string}`[];
}

export interface Tx {
  chainId: number;
  to: `0x${string}`;
  data: `0x${string}`;
  value: bigint;
  description: string;
}

export interface AnnumOptions {
  /** the engine's API root; defaults to the public engine at https://annumfi.fun/api/engine */
  engineUrl?: string;
  rpcUrl?: string;
  client?: PublicClient;
  fetch?: typeof fetch;
  /** Annum's contract addresses; read from the engine's /contracts when not given */
  contracts?: Partial<AnnumAddresses>;
}

export class EngineError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

type Q = Record<string, string | number | bigint | boolean | null | undefined>;
const qs = (q: Q) => {
  const p = Object.entries(q).filter(([, v]) => v !== undefined && v !== null && v !== "");
  return p.length ? "?" + p.map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join("&") : "";
};
const days = termDays;

/** The public, read-only Annum engine behind annumfi.fun. */
export const DEFAULT_ENGINE_URL = "https://annumfi.fun/api/engine";

export class Annum {
  readonly engineUrl: string;
  readonly client: PublicClient;
  private f: typeof fetch;
  private addrs: Partial<AnnumAddresses> | null;

  constructor(o: AnnumOptions = {}) {
    this.engineUrl = (o.engineUrl ?? DEFAULT_ENGINE_URL).replace(/\/$/, "");
    this.client = o.client ?? (createPublicClient({ chain: robinhoodChain, transport: http(o.rpcUrl ?? PUBLIC_RPC) }) as PublicClient);
    this.f = o.fetch ?? fetch;
    this.addrs = o.contracts ?? null;
  }

  // ---------- the engine ----------

  async get<T = unknown>(path: string, q: Q = {}): Promise<T> {
    if (!this.engineUrl) throw new EngineError(0, "no engineUrl: rates, history and quotes come from an Annum engine");
    const r = await this.f(`${this.engineUrl}${path}${qs(q)}`, { headers: { accept: "application/json" } });
    const body = (await r.json().catch(() => ({}))) as { error?: string };
    if (!r.ok) throw new EngineError(r.status, body.error ?? `the engine answered ${r.status}`);
    return body as T;
  }

  board() { return this.get<Board>("/board"); }
  markets(all = false) { return this.get<{ count: number; live: number; markets: unknown[] }>("/markets", { all: all ? 1 : undefined }); }
  market(id: string) { return this.get(`/markets/${id}`); }
  history(id: string, o: { bucket?: "hour" | "day"; from?: number; to?: number } = {}) { return this.get<{ points: HistoryPoint[] }>(`/markets/${id}/history`, o); }
  curve(market: string) { return this.get(`/curve`, { market }); }
  curveHistory(pool: string, o: { from?: number; to?: number } = {}) { return this.get(`/curve/history`, { pool, ...o }); }
  pools() { return this.get(`/pools`); }
  lookback(market: string, o: { days?: number; notional?: bigint } = {}) { return this.get(`/lookback`, { market, ...o }); }
  walletLoans(wallet: string) { return this.get<{ wallet: string; loans: unknown[] }>(`/wallet/${wallet}/loans`); }
  walletPositions(wallet: string) { return this.get(`/wallet/${wallet}/positions`); }
  position(id: number | bigint) { return this.get(`/positions/${id}`); }
  cap(id: number | bigint) { return this.get(`/caps/${id}`); }
  quoteLock(o: { market: string; term?: number | bigint; wallet?: string; notional?: bigint }) { return this.get<Quote>(`/quote/lock`, { market: o.market, term: o.term === undefined ? undefined : days(o.term), wallet: o.wallet, notional: o.notional }); }
  quoteEarn(o: { market: string; term?: number | bigint; amount: bigint }) { return this.get<Quote>(`/quote/earn`, { market: o.market, term: o.term === undefined ? undefined : days(o.term), amount: o.amount }); }
  quoteCap(o: { market: string; term?: number | bigint; notional: bigint; strike: bigint }) { return this.get<Quote>(`/quote/cap`, { market: o.market, term: o.term === undefined ? undefined : days(o.term), notional: o.notional, strike: o.strike }); }
  vaults() { return this.get(`/vaults`); }
  vault(address: string) { return this.get(`/vaults/${address}`); }
  vaultHistory(address: string, from?: number) { return this.get(`/vaults/${address}/history`, { from }); }
  burns() { return this.get(`/burns`); }
  health() { return this.get(`/health`); }
  uptime(hours?: number) { return this.get(`/uptime`, { hours }); }
  keepers() { return this.get(`/keepers`); }

  /** Annum's contract addresses: as given, or from the engine. */
  async contracts(): Promise<Partial<AnnumAddresses>> {
    if (!this.addrs) this.addrs = (await this.get<{ contracts: Partial<AnnumAddresses> }>("/contracts")).contracts;
    return this.addrs;
  }

  private async need(k: keyof Omit<AnnumAddresses, "vaults" | "feeds">): Promise<`0x${string}`> {
    const a = (await this.contracts())[k] as `0x${string}` | null | undefined;
    if (!a) throw new EngineError(0, `Annum's ${k} contract is not deployed yet`);
    return a;
  }

  // ---------- the chain, directly ----------

  /** One Morpho market's real rate now, read from the chain. */
  readRate(market: `0x${string}`) {
    return readRate(this.client, market);
  }

  /** A wallet's Morpho loans on the given markets, read from the chain. */
  readLoans(wallet: `0x${string}`, markets: { id: `0x${string}`; params: MarketParams }[]) {
    return readLoans(this.client, wallet, markets, MORPHO.blue as `0x${string}`);
  }

  poolId(market: `0x${string}`, side: Side, term: bigint | number) {
    return poolId(market, side, BigInt(termDays(term)) * 86_400n);
  }

  // ---------- unsigned transactions ----------

  private tx(to: `0x${string}`, data: `0x${string}`, description: string): Tx {
    return { chainId: CHAIN_ID, to, data, value: 0n, description };
  }

  /** An approval of USDG for `spender` when the wallet's allowance is short (none otherwise). */
  async approvals(wallet: `0x${string}`, spender: `0x${string}`, amount: bigint, token: `0x${string}` = USDG): Promise<Tx[]> {
    const have = (await this.client.readContract({ address: token, abi: Erc20Abi, functionName: "allowance", args: [wallet, spender] })) as bigint;
    if (have >= amount) return [];
    return [this.tx(token, encodeFunctionData({ abi: Erc20Abi, functionName: "approve", args: [spender, maxUint256] }), `approve ${token === USDG ? "USDG" : token} for ${spender}`)];
  }

  /** Lock a rate (or open any swap): approval if needed, then open. `fee` is the most fee to allow for. */
  async prepareSwap(o: SwapInput): Promise<Tx[]> {
    const swaps = await this.need("swaps");
    const deadline = o.deadline ?? BigInt(Math.floor(Date.now() / 1000) + 600);
    const p = { pool: o.pool, payFixed: o.payFixed, notional: o.notional, margin: o.margin, limitRate: o.limitRate, lossLimit: o.lossLimit ?? 0n, autoRoll: o.autoRoll ?? false, rollLimit: o.rollLimit ?? 0n, linkLoan: o.linkLoan ?? false, recipient: o.wallet, deadline };
    return [
      ...(await this.approvals(o.wallet, swaps, o.margin + o.maxFee)),
      this.tx(swaps, encodeFunctionData({ abi: AnnumSwapsAbi, functionName: "open", args: [p] }), `${o.payFixed ? "pay" : "receive"} a fixed rate on ${o.notional} USDG units`),
    ];
  }

  /** Lock the rate of a Morpho loan: a payer swap on the borrow rate linked to the wallet's loan. */
  prepareLock(o: Omit<SwapInput, "payFixed" | "linkLoan">) {
    return this.prepareSwap({ ...o, payFixed: true, linkLoan: true });
  }

  /** Earn a fixed rate: approval if needed, then one deposit into Morpho with its rate locked. */
  async prepareEarn(o: { pool: `0x${string}`; amount: bigint; minRate: bigint; wallet: `0x${string}`; autoRoll?: boolean; rollLimit?: bigint; deadline?: bigint }): Promise<Tx[]> {
    const swaps = await this.need("swaps");
    const e = { pool: o.pool, amount: o.amount, minRate: o.minRate, autoRoll: o.autoRoll ?? false, rollLimit: o.rollLimit ?? 0n, recipient: o.wallet, deadline: o.deadline ?? BigInt(Math.floor(Date.now() / 1000) + 600) };
    return [...(await this.approvals(o.wallet, swaps, o.amount)), this.tx(swaps, encodeFunctionData({ abi: AnnumSwapsAbi, functionName: "openEarn", args: [e] }), `earn a fixed rate on ${o.amount} USDG units`)];
  }

  /** Buy a rate cap: approval if needed, then buy (premium and fee paid once, at most `maxCost`). */
  async prepareCap(o: { pool: `0x${string}`; notional: bigint; strike: bigint; maxCost: bigint; wallet: `0x${string}`; deadline?: bigint }): Promise<Tx[]> {
    const caps = await this.need("caps");
    const d = o.deadline ?? BigInt(Math.floor(Date.now() / 1000) + 600);
    return [...(await this.approvals(o.wallet, caps, o.maxCost)), this.tx(caps, encodeFunctionData({ abi: AnnumCapsAbi, functionName: "buy", args: [o.pool, o.notional, o.strike, o.maxCost, o.wallet, d] }), `buy a cap at ${o.strike} on ${o.notional} USDG units`)];
  }

  /** A limit order: lock (or earn) only when the rate reaches `limitRate`. */
  async prepareOrder(o: OrderInput): Promise<Tx[]> {
    const orders = await this.need("orders");
    const hold = (o.kind === 1 ? o.notional : o.margin + o.maxFee) + o.tip;
    const order = { owner: o.wallet, kind: o.kind, payFixed: o.payFixed, linkLoan: o.linkLoan ?? false, autoRoll: o.autoRoll ?? false, expiry: Number(o.expiry), pool: o.pool, notional: o.notional, margin: o.margin, maxFee: o.maxFee, limitRate: o.limitRate, rollLimit: o.rollLimit ?? 0n, lossLimit: o.lossLimit ?? 0n, tip: o.tip };
    return [...(await this.approvals(o.wallet, orders, hold)), this.tx(orders, encodeFunctionData({ abi: AnnumOrdersAbi, functionName: "place", args: [order] }), `limit order at ${o.limitRate}`)];
  }

  async prepareCancelOrder(id: bigint) {
    return [this.tx(await this.need("orders"), encodeFunctionData({ abi: AnnumOrdersAbi, functionName: "cancel", args: [id] }), `cancel order ${id}`)];
  }

  /** Close a swap at the market (an earn position's early exit). `limitRate`: the worst unwind rate accepted. */
  async prepareClose(id: bigint, limitRate: bigint, to: `0x${string}`) {
    return [this.tx(await this.need("swaps"), encodeFunctionData({ abi: AnnumSwapsAbi, functionName: "close", args: [id, limitRate, to] }), `close swap ${id}`)];
  }

  async prepareSettle(id: bigint) {
    return [this.tx(await this.need("swaps"), encodeFunctionData({ abi: AnnumSwapsAbi, functionName: "settle", args: [id] }), `settle swap ${id}`)];
  }

  async prepareAddMargin(id: bigint, amount: bigint, wallet: `0x${string}`, token: `0x${string}` = USDG) {
    const swaps = await this.need("swaps");
    return [...(await this.approvals(wallet, swaps, amount, token)), this.tx(swaps, encodeFunctionData({ abi: AnnumSwapsAbi, functionName: "addMargin", args: [id, token, amount] }), `add margin to swap ${id}`)];
  }

  async prepareWithdrawMargin(id: bigint, amount: bigint, to: `0x${string}`, token: `0x${string}` = USDG) {
    return [this.tx(await this.need("swaps"), encodeFunctionData({ abi: AnnumSwapsAbi, functionName: "withdrawMargin", args: [id, token, amount, to] }), `take margin out of swap ${id}`)];
  }

  /** Auto-renew on or off, the worst renewal rate (0: any) and the loss limit. */
  async prepareSettings(id: bigint, autoRoll: boolean, rollLimit: bigint, lossLimit: bigint) {
    return [this.tx(await this.need("swaps"), encodeFunctionData({ abi: AnnumSwapsAbi, functionName: "setSettings", args: [id, autoRoll, rollLimit, lossLimit] }), `settings of swap ${id}`)];
  }

  /** Claim what settlements, stops and liquidations credited (USDG, or a stock token). */
  async prepareClaim(to: `0x${string}`, token?: `0x${string}`) {
    const swaps = await this.need("swaps");
    const data = token ? encodeFunctionData({ abi: AnnumSwapsAbi, functionName: "claimToken", args: [token, to] }) : encodeFunctionData({ abi: AnnumSwapsAbi, functionName: "claim", args: [to] });
    return [this.tx(swaps, data, "claim")];
  }

  async prepareClaimCap(to: `0x${string}`) {
    return [this.tx(await this.need("caps"), encodeFunctionData({ abi: AnnumCapsAbi, functionName: "claim", args: [to] }), "claim cap payouts")];
  }

  async prepareVaultDeposit(vault: `0x${string}`, amount: bigint, wallet: `0x${string}`) {
    return [...(await this.approvals(wallet, vault, amount)), this.tx(vault, encodeFunctionData({ abi: AnnumVaultAbi, functionName: "deposit", args: [amount, wallet] }), `deposit ${amount} USDG units`)];
  }

  async prepareVaultRedeem(vault: `0x${string}`, shares: bigint, wallet: `0x${string}`) {
    return [this.tx(vault, encodeFunctionData({ abi: AnnumVaultAbi, functionName: "redeem", args: [shares, wallet, wallet] }), `redeem ${shares} shares`)];
  }
}

export interface SwapInput {
  pool: `0x${string}`;
  payFixed: boolean;
  notional: bigint;
  margin: bigint;
  /** the most fee to approve on top of the margin */
  maxFee: bigint;
  /** the worst fixed rate accepted: the most a payer pays, the least a receiver gets */
  limitRate: bigint;
  wallet: `0x${string}`;
  linkLoan?: boolean;
  autoRoll?: boolean;
  rollLimit?: bigint;
  lossLimit?: bigint;
  deadline?: bigint;
}

export interface OrderInput {
  pool: `0x${string}`;
  kind: 0 | 1;
  payFixed: boolean;
  notional: bigint;
  margin: bigint;
  maxFee: bigint;
  limitRate: bigint;
  tip: bigint;
  expiry: bigint;
  wallet: `0x${string}`;
  linkLoan?: boolean;
  autoRoll?: boolean;
  rollLimit?: bigint;
  lossLimit?: bigint;
}

export interface Board {
  at: number | null;
  block: string | null;
  window: number | null;
  rows: { id: string; collateral: { token: string; symbol: string | null; decimals: number | null }; borrowApr: string; supplyApr: string; avgBorrowApr: string; avgSupplyApr: string; avgReady: boolean; utilization: string; supplied: string; borrowed: string; realized: { day: string | null; week: string | null; month: string | null } }[];
}

export interface HistoryPoint {
  ts: number;
  borrowIndex: string;
  supplyIndex: string;
  rate: string;
  borrowed: string;
  supplied: string;
}

export type Quote = Record<string, unknown> & { available: boolean; reason?: string };
