// Principal and Yield: every series the factory created (found by reading the factory, kept in SQLite), its live
// figures (supply, what its deposit is worth, the index) and its implied fixed rate, read in one multicall; the rate
// kept an hour at a time for its history; a wallet's holdings; and the split quote. Every number comes from the
// contracts in the block they are read; the implied rate is AnnumImpliedRate's, never one made up here.
import type { PublicClient } from "viem";
import { AnnumSeriesAbi, AnnumSeriesFactoryAbi, AnnumImpliedRateAbi, impliedSource, principalValue, expectedInterest, seriesDate, seriesKind, type SeriesList, type SeriesView, type SeriesHolding, type SplitQuote } from "annum-sdk";
import type { DB } from "../db.js";
import type { Contracts } from "../config.js";
import { revertReason } from "./reader.js";

type Pub = Pick<PublicClient, "multicall" | "readContract" | "getBlock">;
const json = <T>(v: T): T => JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x)));
const ONE_USDG = 1_000_000n;

interface Row {
  address: `0x${string}`;
  market: `0x${string}`;
  maturity: number;
  principal: `0x${string}`;
  feed: `0x${string}` | null;
  name: string;
  symbol: string;
}

/** The chain's clock: a local fork can be ahead of the wall clock. */
export const chainNow = async (pub: Pick<PublicClient, "getBlock">) => Number((await pub.getBlock({ blockTag: "latest" })).timestamp);

/** Adds every series the factory created since the last look. Returns how many were new. */
export async function syncSeries(db: DB, pub: Pub, c: Contracts): Promise<number> {
  if (!c.seriesFactory) return 0;
  const list = ((await pub.readContract({ address: c.seriesFactory, abi: AnnumSeriesFactoryAbi, functionName: "seriesList" })) as string[]).map((a) => a.toLowerCase() as `0x${string}`);
  const known = new Set((db.prepare("SELECT address FROM series").all() as { address: string }[]).map((r) => r.address));
  const fresh = list.filter((a) => !known.has(a));
  if (!fresh.length) return 0;
  const fns = ["market", "maturity", "principal", "name", "symbol"] as const;
  const r = (await pub.multicall({
    contracts: fresh.flatMap((a) => [...fns.map((f) => ({ address: a, abi: AnnumSeriesAbi, functionName: f })), { address: c.seriesFactory!, abi: AnnumSeriesFactoryAbi, functionName: "feedOf", args: [a] }]) as never,
    allowFailure: false,
  })) as unknown[];
  const ins = db.prepare("INSERT OR IGNORE INTO series (address, market, maturity, principal, feed, name, symbol) VALUES (?,?,?,?,?,?,?)");
  const n = fns.length + 1;
  fresh.forEach((a, i) => {
    const g = (k: number) => r[i * n + k];
    ins.run(a, String(g(0)).toLowerCase(), Number(g(1)), String(g(2)).toLowerCase(), g(5) ? String(g(5)).toLowerCase() : null, String(g(3)), String(g(4)));
  });
  return fresh.length;
}

export function seriesRows(db: DB): Row[] {
  return db.prepare("SELECT address, market, maturity, principal, feed, name, symbol FROM series ORDER BY maturity, market").all() as Row[];
}

type Summary = { matured: boolean; paused: boolean; principalSupply: bigint; yieldSupply: bigint; totalAssets: bigint; index: bigint; maturityIndex: bigint };

/** Every series with its live figures and implied rate. `symbolOf` names a market's collateral. Records each series'
 *  rate once an hour (the last read of the hour stays). */
export async function seriesLive(db: DB, pub: Pub, c: Contracts, symbolOf: (market: string) => string | null): Promise<SeriesList> {
  if (!c.seriesFactory) return { deployed: false, at: null, factory: null, implied: c.impliedRate, schedule: [], series: [] };
  await syncSeries(db, pub, c);
  const rows = seriesRows(db);
  const now = await chainNow(pub);
  const schedule = ((await pub.readContract({ address: c.seriesFactory, abi: AnnumSeriesFactoryAbi, functionName: "schedule" })) as bigint[]).map(Number);
  const r = (await pub.multicall({
    contracts: rows.flatMap((s) => [
      { address: s.address, abi: AnnumSeriesAbi, functionName: "summary" },
      ...(c.impliedRate ? [{ address: c.impliedRate, abi: AnnumImpliedRateAbi, functionName: "rateOf", args: [s.address] }] : []),
    ]) as never,
    allowFailure: true,
  })) as { result?: unknown }[];
  const per = c.impliedRate ? 2 : 1;
  const ins = db.prepare("INSERT OR REPLACE INTO series_hourly (series, hour, ts, rate, source, ready, principal_supply, yield_supply, total_assets, idx) VALUES (?,?,?,?,?,?,?,?,?,?)");
  const series: SeriesView[] = [];
  rows.forEach((s, i) => {
    const sum = r[i * per]?.result as Summary | undefined;
    if (!sum) return;
    const imp = (c.impliedRate ? r[i * per + 1]?.result : undefined) as readonly [bigint, number, boolean] | undefined;
    const ready = !!imp?.[2];
    const rate = ready ? imp![0] : null;
    const left = BigInt(Math.max(0, s.maturity - now));
    series.push({
      address: s.address,
      market: s.market,
      collateralSymbol: symbolOf(s.market),
      maturity: s.maturity,
      date: seriesDate(s.maturity),
      kind: seriesKind(s.maturity),
      principal: s.principal,
      feed: s.feed,
      name: s.name,
      symbol: s.symbol,
      matured: sum.matured,
      paused: sum.paused,
      principalSupply: sum.principalSupply.toString(),
      yieldSupply: sum.yieldSupply.toString(),
      totalAssets: sum.totalAssets.toString(),
      index: sum.index.toString(),
      maturityIndex: sum.maturityIndex.toString(),
      implied: { rate: rate === null ? null : rate.toString(), source: impliedSource(imp?.[1] ?? 0), ready },
      principalPrice: sum.matured ? ONE_USDG.toString() : rate === null ? null : principalValue(ONE_USDG, rate, left).toString(),
    });
    ins.run(s.address, Math.floor(now / 3600) * 3600, now, rate === null ? null : rate.toString(), Number(imp?.[1] ?? 0), ready ? 1 : 0, sum.principalSupply.toString(), sum.yieldSupply.toString(), sum.totalAssets.toString(), sum.index.toString());
  });
  return { deployed: true, at: now, factory: c.seriesFactory, implied: c.impliedRate, schedule, series };
}

/** One series' implied rate and supply over time, one point an hour. */
export function seriesHistory(db: DB, address: string, from = 0) {
  return (db.prepare("SELECT ts, rate, source, ready, principal_supply, yield_supply, total_assets FROM series_hourly WHERE series = ? AND ts >= ? ORDER BY hour").all(address.toLowerCase(), from) as { ts: number; rate: string | null; source: number; ready: number; principal_supply: string; yield_supply: string; total_assets: string }[]).map((p) => ({
    ts: p.ts,
    rate: p.rate,
    source: impliedSource(p.source),
    principalSupply: p.principal_supply,
    yieldSupply: p.yield_supply,
    totalAssets: p.total_assets,
  }));
}

/** A wallet's Principal, Yield and unclaimed interest in every series where it holds any. */
export async function walletSeries(db: DB, pub: Pub, c: Contracts, wallet: `0x${string}`): Promise<{ wallet: string; holdings: SeriesHolding[] }> {
  if (!c.seriesFactory) return { wallet, holdings: [] };
  await syncSeries(db, pub, c);
  const rows = seriesRows(db);
  const now = await chainNow(pub);
  const r = (await pub.multicall({ contracts: rows.map((s) => ({ address: s.address, abi: AnnumSeriesAbi, functionName: "holding", args: [wallet] })) as never, allowFailure: true })) as { result?: { principal: bigint; yield: bigint; claimableAssets: bigint; principalAssets: bigint } }[];
  const holdings: SeriesHolding[] = [];
  rows.forEach((s, i) => {
    const h = r[i]?.result;
    // Yield past maturity with its interest claimed is worth nothing more, so a matured series shows only while there is
    // Principal to redeem or interest to claim
    const matured = now >= s.maturity;
    if (!h || (h.principal === 0n && h.claimableAssets === 0n && (h.yield === 0n || matured))) return;
    holdings.push({ series: s.address, market: s.market, maturity: s.maturity, date: seriesDate(s.maturity), matured, principal: h.principal.toString(), yield: h.yield.toString(), claimable: h.claimableAssets.toString(), principalAssets: h.principalAssets.toString() });
  });
  return json({ wallet, holdings });
}

/** What a split of `amount` USDG into a series gives now, and what each half is worth at the implied rate. */
export async function splitQuote(db: DB, pub: Pub, c: Contracts, series: `0x${string}`, amount: bigint): Promise<SplitQuote | undefined> {
  if (!c.seriesFactory) return { available: false, reason: "Principal and Yield are not deployed yet", series, amount: amount.toString(), maturity: 0, secondsLeft: 0 };
  await syncSeries(db, pub, c);
  const row = seriesRows(db).find((s) => s.address === series);
  if (!row) return undefined;
  const now = await chainNow(pub);
  const left = Math.max(0, row.maturity - now);
  const quote0: SplitQuote = { available: false, series, amount: amount.toString(), maturity: row.maturity, secondsLeft: left };
  if (left === 0) return { ...quote0, reason: "This series has matured: Principal now redeems, and nothing new can be split" };
  let minted: bigint;
  try {
    minted = (await pub.readContract({ address: series, abi: AnnumSeriesAbi, functionName: "previewSplit", args: [amount] })) as bigint;
  } catch (e) {
    return { ...quote0, reason: revertReason(e) };
  }
  if (minted === 0n) {
    const paused = (await pub.readContract({ address: c.seriesFactory, abi: AnnumSeriesFactoryAbi, functionName: "isPaused", args: [row.market] })) as boolean;
    return { ...quote0, reason: paused ? "New splits are paused on this market" : "The amount is too small, or Morpho's index is below its high-water mark after a loss" };
  }
  let rate: bigint | null = null;
  let source: number = 0;
  if (c.impliedRate) {
    const r = (await pub.readContract({ address: c.impliedRate, abi: AnnumImpliedRateAbi, functionName: "rateOf", args: [series] }).catch(() => null)) as readonly [bigint, number, boolean] | null;
    if (r?.[2]) [rate, source] = [r[0], r[1]];
  }
  const pv = rate === null ? null : principalValue(minted, rate, BigInt(left));
  return json({
    ...quote0,
    available: true,
    minted: minted.toString(),
    impliedRate: rate === null ? null : rate.toString(),
    impliedSource: impliedSource(source),
    principalValue: pv === null ? null : pv.toString(),
    yieldValue: pv === null ? null : (minted - pv).toString(),
    expectedInterest: rate === null ? null : expectedInterest(minted, rate, BigInt(left)).toString(),
  });
}
