// The lock quote: a wallet's loan (or a notional), today's rate, the time-averaged rate, the rate a lock would fix and
// what the term costs either way. Real Morpho figures always; the locked rate only from Annum's deployed pools.
import { initialMargin, interestFor, readLoans, type MarketParams } from "annum-sdk";
import type { PublicClient } from "viem";
import type { RateBoard } from "../board.js";
import { AnnumReader, NotAvailable, revertReason } from "./reader.js";

const json = (v: unknown) => JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x)));

export interface LockQuoteInput {
  market: `0x${string}`;
  term: bigint;
  wallet: `0x${string}` | null;
  notional: bigint | null;
}

export async function lockQuote(client: Pick<PublicClient, "multicall" | "getBlock">, board: RateBoard, reader: AnnumReader, q: LockQuoteInput, params: MarketParams) {
  const row = board.row(q.market);
  const todayApr = row ? BigInt(row.borrowApr) : null;
  const avgApr = row ? BigInt(row.avgBorrowApr) : null;
  let debt: bigint | null = null;
  if (q.wallet) {
    const [l] = await readLoans(client, q.wallet, [{ id: q.market, params }]);
    debt = l?.debt ?? 0n;
  }
  const notional = q.notional ?? debt ?? 0n;
  const out: Record<string, unknown> = {
    market: q.market,
    term: Number(q.term),
    wallet: q.wallet,
    debt,
    notional,
    todayApr,
    avgApr,
    costAtToday: todayApr === null ? null : interestFor(notional, todayApr, q.term),
    initialMargin: initialMargin(notional, q.term),
  };
  if (notional === 0n) return json({ ...out, available: false, reason: q.wallet ? "this wallet has no loan on this market" : "give a wallet or a notional" });
  try {
    const r = (await reader.lockQuote(q.market, q.term, q.wallet, q.notional ?? 0n)) as { lockedRate: bigint; fee: bigint; lockedCost: bigint; initialMargin: bigint; pool: string };
    return json({ ...out, available: true, pool: r.pool, lockedRate: r.lockedRate, fee: r.fee, lockedCost: r.lockedCost, initialMargin: r.initialMargin, saving: out.costAtToday === null ? null : (out.costAtToday as bigint) - r.lockedCost });
  } catch (e) {
    return json({ ...out, available: false, reason: e instanceof NotAvailable ? e.message : revertReason(e) });
  }
}
