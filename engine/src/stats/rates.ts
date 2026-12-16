// Annum's rate feeds and what they stand on. Each feed publishes one pool's expected rate (the pool's mid) on chain in
// the shape other contracts read. A feed's pool, market, side and term are read once; after that every feed is read
// once a minute, and the time it last answered is kept. The rates themselves come from the pools' mids the engine
// already records at every board refresh (curve_points, and one row an hour in curve_hourly), set beside Morpho's
// floating rate from the board and the indexed history.
import type { PublicClient } from "viem";
import { AnnumRateFeedAbi, RatePoolsAbi, WAD, YEAR } from "annum-sdk";
import type { DB } from "../db.js";
import type { Contracts } from "../config.js";
import type { Board } from "../board.js";
import { marketById } from "../morpho/discover.js";

type Pub = Pick<PublicClient, "multicall">;

interface FeedRow {
  address: string;
  pool: string;
  market: string;
  side: number;
  term: number;
  description: string;
  read_at: number | null;
  answer: string | null;
  answered_at: number | null;
}

/** Learns any feed not yet known (its pool, and the pool's market, side and term), then reads every feed's latest
 *  answer. A feed whose pool cannot quote reverts; that read is kept as read, without an answer. */
export async function readFeeds(db: DB, pub: Pub, c: Contracts, now = Math.floor(Date.now() / 1000)) {
  if (!c.feeds.length || !c.pools) return 0;
  const known = new Set((db.prepare("SELECT address FROM feeds").all() as { address: string }[]).map((r) => r.address));
  const fresh = c.feeds.filter((f) => !known.has(f));
  if (fresh.length) {
    const meta = (await pub.multicall({ contracts: fresh.flatMap((f) => [{ address: f, abi: AnnumRateFeedAbi, functionName: "pool" }, { address: f, abi: AnnumRateFeedAbi, functionName: "description" }]) as never, allowFailure: true })) as { result?: unknown }[];
    const pools = fresh.map((_, i) => meta[i * 2]?.result as `0x${string}` | undefined);
    const info = (await pub.multicall({ contracts: pools.filter(Boolean).map((p) => ({ address: c.pools!, abi: RatePoolsAbi, functionName: "info", args: [p] })) as never, allowFailure: true })) as { result?: readonly [string, number, number, boolean] }[];
    const ins = db.prepare("INSERT OR IGNORE INTO feeds (address, pool, market, side, term, description) VALUES (?,?,?,?,?,?)");
    let k = 0;
    db.transaction(() => {
      fresh.forEach((f, i) => {
        const pool = pools[i];
        if (!pool) return;
        const r = info[k++]?.result;
        if (!r) return;
        ins.run(f, pool.toLowerCase(), String(r[0]).toLowerCase(), Number(r[1]), Number(r[2]), String(meta[i * 2 + 1]?.result ?? ""));
      });
    })();
  }
  const feeds = db.prepare("SELECT address FROM feeds").all() as { address: `0x${string}` }[];
  if (!feeds.length) return 0;
  const r = (await pub.multicall({ contracts: feeds.map((f) => ({ address: f.address, abi: AnnumRateFeedAbi, functionName: "latestRoundData" })) as never, allowFailure: true })) as { status: string; result?: readonly [bigint, bigint, bigint, bigint, bigint] }[];
  const upd = db.prepare("UPDATE feeds SET read_at = ?, answer = COALESCE(?, answer), answered_at = COALESCE(?, answered_at) WHERE address = ?");
  let answered = 0;
  db.transaction(() => {
    feeds.forEach((f, i) => {
      const x = r[i];
      const ok = x?.status === "success" && x.result;
      if (ok) answered++;
      upd.run(now, ok ? x.result![1].toString() : null, ok ? Number(x.result![3]) : null, f.address);
    });
  })();
  return answered;
}

const WEEK = 7 * 86_400;

/** What Morpho charged borrowers and paid lenders on a market over each 3 hours: the rate each interest accrual says
 *  applied since the one before it (Morpho's own prevBorrowRate), averaged over the time it applied. It reads the rate
 *  Morpho reports rather than the change of the index over time, so a block time the history had to estimate (while
 *  catching up) moves a point along the time axis but never changes its value. Per annum, as WAD strings. */
export const FLOAT_STEP = 3 * 3600;
function floatingHistory(db: DB, market: string, from: number, now: number) {
  const fee = BigInt((db.prepare("SELECT fee FROM market_state WHERE id = ?").get(market) as { fee: string } | undefined)?.fee ?? "0");
  const before = db.prepare("SELECT ts FROM accruals WHERE market = ? AND ts < ? ORDER BY ts DESC, block DESC, log_index DESC LIMIT 1").get(market, from) as { ts: number } | undefined;
  const rows = db.prepare("SELECT ts, rate, tba, tsa FROM accruals WHERE market = ? AND ts >= ? ORDER BY ts, block, log_index").all(market, from) as { ts: number; rate: string; tba: string; tsa: string }[];
  const buckets = new Map<number, { t: bigint; b: bigint; s: bigint }>();
  // each accrual's rate held from the accrual before it to this one: spread it over the blocks of time it covers
  let prev = Math.max(before?.ts ?? from, from);
  for (const r of rows) {
    const borrow = BigInt(r.rate) * YEAR;
    const tsa = BigInt(r.tsa);
    const supply = tsa > 0n ? (((borrow * BigInt(r.tba)) / tsa) * (WAD - fee)) / WAD : 0n;
    // an accrual in the same second still counts for one
    let a = Math.min(prev, r.ts - 1);
    while (a < r.ts) {
      const k = Math.floor(a / FLOAT_STEP) * FLOAT_STEP;
      const end = Math.min(r.ts, k + FLOAT_STEP);
      const dt = BigInt(end - a);
      const x = buckets.get(k) ?? { t: 0n, b: 0n, s: 0n };
      x.t += dt;
      x.b += borrow * dt;
      x.s += supply * dt;
      buckets.set(k, x);
      a = end;
    }
    prev = r.ts;
  }
  return [...buckets.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([k, x]) => ({ ts: Math.min(now, k + FLOAT_STEP), borrow: (x.b / x.t).toString(), supply: (x.s / x.t).toString() }));
}

function poolHistory(db: DB, pool: string, from: number) {
  return (db.prepare("SELECT hour, mid FROM curve_hourly WHERE pool = ? AND hour >= ? ORDER BY hour").all(pool, from) as { hour: number; mid: string }[]).map((r) => ({ ts: r.hour, rate: r.mid }));
}

/** Every market with feeds: Morpho's rates now, and for each term both sides' feed with its pool's rate, when that was
 *  last read and when the feed last answered, and the last seven days an hour at a time. */
export function ratesView(db: DB, board: Board | null, now = Math.floor(Date.now() / 1000), feedOrder: string[] = []) {
  const feeds = db.prepare("SELECT * FROM feeds ORDER BY market, term, side").all() as FeedRow[];
  const latest = db.prepare("SELECT ts, mid, ready FROM curve_points WHERE pool = ? ORDER BY ts DESC LIMIT 1");
  const from = Math.floor((now - WEEK) / 3600) * 3600;
  const byMarket = new Map<string, FeedRow[]>();
  for (const f of feeds) byMarket.set(f.market, [...(byMarket.get(f.market) ?? []), f]);
  // markets in the order their feeds were deployed, the order the vaults are named in
  const order = (id: string) => {
    const i = Math.min(...byMarket.get(id)!.map((f) => feedOrder.indexOf(f.address)).filter((x) => x >= 0));
    return Number.isFinite(i) ? i : 1e6;
  };
  const seen = new Map<string, number>();
  const markets = [...byMarket.keys()].sort((a, b) => order(a) - order(b) || a.localeCompare(b)).map((id) => {
    const row = board?.rows.find((r) => r.id === id) ?? null;
    const fs = byMarket.get(id)!;
    const side = (f: FeedRow | undefined) => {
      if (!f) return null;
      const l = latest.get(f.pool) as { ts: number; mid: string; ready: number } | undefined;
      return { feed: f.address, pool: f.pool, description: f.description, rate: l?.mid ?? null, ready: !!l?.ready, rateAt: l?.ts ?? null, readAt: f.read_at, answer: f.answer, answeredAt: f.answered_at };
    };
    const terms = [...new Set(fs.map((f) => f.term))].sort((a, b) => a - b).map((term) => {
      const borrow = fs.find((f) => f.term === term && f.side === 0);
      const supply = fs.find((f) => f.term === term && f.side === 1);
      return {
        days: Math.round(term / 86_400),
        borrow: side(borrow),
        supply: side(supply),
        history: { borrow: borrow ? poolHistory(db, borrow.pool, from) : [], supply: supply ? poolHistory(db, supply.pool, from) : [] },
      };
    });
    const symbol = row?.collateral.symbol ?? marketById(db, id)?.collateralSymbol ?? null;
    // two markets on the same collateral are told apart as the vaults are: the second is "-2"
    const n = (seen.get(symbol ?? "") ?? 0) + 1;
    seen.set(symbol ?? "", n);
    return {
      id,
      symbol,
      label: symbol && n > 1 ? `${symbol}-${n}` : symbol,
      borrowApr: row?.borrowApr ?? null,
      supplyApr: row?.supplyApr ?? null,
      avgBorrowApr: row?.avgBorrowApr ?? null,
      avgSupplyApr: row?.avgSupplyApr ?? null,
      terms,
      floating: floatingHistory(db, id, from, now),
    };
  });
  return { at: board?.at ?? now, feeds: feeds.length, answering: feeds.filter((f) => f.answered_at !== null && f.read_at !== null && f.answered_at >= f.read_at - 120).length, from, markets };
}
