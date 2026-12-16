// The Annum MCP server: Morpho's real USDG rates, Annum's curve and quotes, and unsigned transactions to lock a rate,
// take a fixed-rate loan in one step, earn a fixed rate, buy a cap, or split a deposit into Principal and Yield, as
// tools an AI agent can call. Read-only and keyless by design: it prepares
// transactions, it never signs or sends one. Amounts are taken and given as decimal text (USDG, percent a year) and also
// returned in raw units.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { Annum, formatFixed, formatRate, formatUsdg, parseFixed, parseRate, parseUsdg, seriesSchedule, seriesDate, seriesKind, type SeriesView, type Tx } from "annum-sdk";

export interface ServerOptions {
  /** the engine's API root; defaults to the public engine at https://annumfi.fun/api/engine */
  engineUrl?: string;
  annum?: Annum;
  rpcUrl?: string;
}

const VERSION = "0.4.0";
const big = (_k: string, x: unknown) => (typeof x === "bigint" ? x.toString() : x);
const text = (v: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(v, big, 2) }] });
const fail = (m: string) => ({ content: [{ type: "text" as const, text: m }], isError: true });
const id32 = z.string().regex(/^0x[0-9a-fA-F]{64}$/).describe("a Morpho market id (0x and 64 hex characters)");
const addr = z.string().regex(/^0x[0-9a-fA-F]{40}$/).describe("a wallet address");
const usdg = (what: string) => z.string().regex(/^\d+(\.\d{1,6})?$/).describe(`${what}, in USDG (for example "250000" or "1000.50")`);
const pct = (what: string) => z.string().regex(/^\d+(\.\d+)?%?$/).describe(`${what}, percent a year (for example "4.5")`);
const term = z.union([z.literal(7), z.literal(30), z.literal(90), z.literal(180)]).optional().describe("term in days: 7, 30, 90 or 180 (30 when absent)");

const txJson = (txs: Tx[]) => txs.map((t) => ({ chainId: t.chainId, to: t.to, data: t.data, value: t.value.toString(), description: t.description }));

/** Adds readable figures next to the raw ones of a quote. */
function readable(q: Record<string, unknown>) {
  const out: Record<string, unknown> = { ...q };
  for (const [k, v] of Object.entries(q)) {
    if (typeof v !== "string" || !/^-?\d+$/.test(v)) continue;
    if (/Apr$|Rate$|^strike$|^forward$|^vol$|^band$/.test(k) && !/^(secondsLeft|maturity)$/.test(k)) out[`${k}Text`] = formatRate(BigInt(v));
    else if (/^(debt|notional|amount|fee|deposit|atEnd|atTodayRate|costAtToday|lockedCost|saving|initialMargin|premium|cost|maxPayout|floatingCost|saved|minted|principalValue|yieldValue|expectedInterest)$/.test(k)) out[`${k}Text`] = `${formatUsdg(BigInt(v))} USDG`;
  }
  return out;
}

export function createServer(o: ServerOptions = {}): McpServer {
  const annum = o.annum ?? new Annum({ engineUrl: o.engineUrl ?? process.env.ANNUM_ENGINE_URL ?? "https://annumfi.fun/api/engine", rpcUrl: o.rpcUrl ?? process.env.ANNUM_RPC_URL });
  const server = new McpServer({ name: "annum", version: VERSION });
  const run = async (f: () => Promise<unknown>) => {
    try {
      return text(await f());
    } catch (e) {
      return fail((e as Error).message);
    }
  };

  server.registerTool("rate_board", { title: "Morpho USDG rates", description: "Every live Morpho market that lends USDG on Robinhood Chain: the borrow and supply rate now, the 6 hour time-averaged rate Annum prices against, utilization, size, and the rate borrowers really paid over the last day, week and month.", inputSchema: {} }, () =>
    run(async () => {
      const b = await annum.board();
      return { at: b.at, block: b.block, markets: b.rows.map((r) => ({ id: r.id, collateral: r.collateral.symbol, borrowNow: formatRate(BigInt(r.borrowApr)), borrowAverage: formatRate(BigInt(r.avgBorrowApr)), supplyNow: formatRate(BigInt(r.supplyApr)), utilization: formatRate(BigInt(r.utilization)), supplied: `${formatUsdg(BigInt(r.supplied), 0)} USDG`, borrowed: `${formatUsdg(BigInt(r.borrowed), 0)} USDG`, realized: Object.fromEntries(Object.entries(r.realized).map(([k, v]) => [k, v === null ? null : formatRate(BigInt(v))])) })) };
    }),
  );

  server.registerTool("market_history", { title: "Rate history", description: "A Morpho USDG market's rate history from its first block, one point per day or hour: both share-price indices, the rate charged, and its size.", inputSchema: { market: id32, bucket: z.enum(["day", "hour"]).optional(), days: z.number().int().min(1).max(400).optional().describe("how far back (all of it when absent)") } }, ({ market, bucket, days }) =>
    run(async () => {
      const from = days ? Math.floor(Date.now() / 1000) - days * 86_400 : undefined;
      const h = await annum.history(market, { bucket: bucket ?? "day", from });
      return { market, points: h.points.map((p) => ({ ts: p.ts, rate: formatRate(BigInt(p.rate) * 31_536_000n), borrowIndex: p.borrowIndex, supplyIndex: p.supplyIndex, borrowed: p.borrowed, supplied: p.supplied })) };
    }),
  );

  server.registerTool("rate_curve", { title: "Rate curve", description: "The expected rate for 7, 30, 90 and 180 days on a market, borrow and supply side, from Annum's pools (each pool's price is the time-averaged rate moved by what fixed-rate traders are doing).", inputSchema: { market: id32 } }, ({ market }) => run(() => annum.curve(market)));

  server.registerTool("lookback", { title: "What locking would have saved", description: "What locking a notional on a market N days ago would have saved against paying Morpho's floating rate since, from the real history. When the market's history is shorter than N days, it covers what there is and says so (partial, coveredDays, note).", inputSchema: { market: id32, days: z.number().int().min(1).max(365), notional: usdg("notional").optional() } }, ({ market, days, notional }) =>
    run(async () => readable((await annum.lookback(market, { days, notional: notional ? parseUsdg(notional) : undefined })) as Record<string, unknown>)),
  );

  server.registerTool("wallet_loans", { title: "A wallet's Morpho loans", description: "Every Morpho USDG loan a wallet has on the markets on the board: debt now (interest accrued to the block), collateral and today's rate.", inputSchema: { wallet: addr } }, ({ wallet }) => run(() => annum.walletLoans(wallet)));

  server.registerTool("quote_lock", { title: "Quote: lock your rate", description: "What locking costs: today's rate, the time-averaged rate, the fixed rate a lock would pay, the fee, and the term's cost both ways. Give a wallet to size the lock to its loan, or a notional.", inputSchema: { market: id32, term, wallet: addr.optional(), notional: usdg("notional").optional() } }, ({ market, term: t, wallet, notional }) =>
    run(async () => readable(await annum.quoteLock({ market, term: t, wallet, notional: notional ? parseUsdg(notional) : undefined }))),
  );

  server.registerTool("quote_earn", { title: "Quote: earn a fixed rate", description: "One USDG deposit into Morpho with its rate locked: what goes in, the fixed rate, and the exact amount at the end of the term.", inputSchema: { market: id32, term, amount: usdg("amount") } }, ({ market, term: t, amount }) =>
    run(async () => readable(await annum.quoteEarn({ market, term: t, amount: parseUsdg(amount) }))),
  );

  server.registerTool("quote_cap", { title: "Quote: rate cap", description: "A cap on Morpho's borrow rate: pay once, and for the term it pays back what Morpho charges above the strike (up to 25 points above it). Premium, fee, most payout, and what it pays at a few average rates.", inputSchema: { market: id32, term, notional: usdg("notional"), strike: pct("strike") } }, ({ market, term: t, notional, strike }) =>
    run(async () => readable(await annum.quoteCap({ market, term: t, notional: parseUsdg(notional), strike: parseRate(strike) }))),
  );

  const poolOf = (market: string, side: "borrow" | "supply", t?: number) => annum.poolId(market as `0x${string}`, side, t ?? 30);
  const slip = (r: bigint, up: boolean) => (up ? r + r / 100n + 10n ** 15n : r > r / 100n + 10n ** 15n ? r - r / 100n - 10n ** 15n : 0n);

  server.registerTool("prepare_lock", { title: "Prepare: lock a loan's rate", description: "Unsigned transactions that lock the rate of the wallet's Morpho loan (a swap paying the fixed rate, linked to the loan): a USDG approval if needed, then the swap. Quote first; the wallet signs. Never sends anything.", inputSchema: { market: id32, term, wallet: addr, notional: usdg("notional (the loan's size)"), margin: usdg("margin to post (at least the quote's initial margin)"), maxRate: pct("the most fixed rate to accept").optional(), autoRoll: z.boolean().optional(), rollLimit: pct("renew only at or under this rate").optional() } }, (a) =>
    run(async () => {
      const notional = parseUsdg(a.notional);
      const q = await annum.quoteLock({ market: a.market, term: a.term, notional });
      const fee = BigInt((q.fee as string | undefined) ?? "0");
      const limit = a.maxRate ? parseRate(a.maxRate) : q.lockedRate ? slip(BigInt(q.lockedRate as string), true) : null;
      if (limit === null) throw new Error(`no locked rate to protect: ${q.reason ?? "quote unavailable"}`);
      const txs = await annum.prepareLock({ pool: poolOf(a.market, "borrow", a.term), notional, margin: parseUsdg(a.margin), maxFee: fee + fee / 10n + 1n, limitRate: limit, wallet: a.wallet as `0x${string}`, autoRoll: a.autoRoll, rollLimit: a.rollLimit ? parseRate(a.rollLimit) : 0n });
      return { chainId: 4663, quote: readable(q), maxRate: formatRate(limit), transactions: txJson(txs) };
    }),
  );

  server.registerTool("prepare_fixed_loan", { title: "Prepare: a fixed-rate loan in one step", description: "The ordered, unsigned calls for a fixed-rate loan on a Morpho USDG market: approve the collateral for Morpho (if needed), supplyCollateral, borrow, approve USDG for Annum (if needed), then lock the rate of exactly the borrowed amount for the term. Send them as one EIP-5792 batch (wallet_sendCalls) or one after another, in order. The loan must open at or under the safe LTV, four fifths of the market's liquidation LTV; the answer gives the LTV. When Annum has no rate for the market yet, `fixed` is false, `lock.reason` says why and `calls` is empty: no rate is ever made up. Pass borrowOnly to get the calls for the Morpho loan alone, at the floating rate. Never sends anything.", inputSchema: { market: id32, term, wallet: addr, collateral: z.string().regex(/^\d+(\.\d{1,18})?$/).describe('collateral to post now, in whole tokens of the market\'s collateral (for example "10" or "0.5"; "0" when enough is already posted)'), borrow: usdg("USDG to borrow; the lock covers exactly this"), borrowOnly: z.boolean().optional().describe("true: leave the lock out and borrow at Morpho's floating rate"), maxRate: pct("the most fixed rate to accept").optional(), autoRoll: z.boolean().optional() } }, (a) =>
    run(async () => {
      const row = (await annum.board()).rows.find((r) => r.id.toLowerCase() === a.market.toLowerCase());
      if (!row || row.collateral.decimals === null) throw new Error("this market is not a live Morpho USDG market on the rate board");
      const dec = row.collateral.decimals;
      const sym = row.collateral.symbol ?? "collateral";
      const r = await annum.prepareFixedLoan({ market: a.market as `0x${string}`, collateral: parseFixed(a.collateral, dec), borrow: parseUsdg(a.borrow), term: a.term, wallet: a.wallet as `0x${string}`, borrowOnly: a.borrowOnly, maxRate: a.maxRate ? parseRate(a.maxRate) : undefined, autoRoll: a.autoRoll });
      const u = (v: bigint | null) => (v === null ? null : `${formatUsdg(v)} USDG`);
      const p = (v: bigint | null) => (v === null ? null : formatRate(v));
      return {
        chainId: 4663,
        market: r.market,
        termDays: r.term,
        fixed: r.fixed,
        loan: {
          collateral: sym,
          collateralAdded: `${formatFixed(r.collateral.added, dec)} ${sym}`,
          collateralTotal: `${formatFixed(r.collateral.total, dec)} ${sym}`,
          collateralValue: u(r.collateral.value),
          debtBefore: u(r.debt.before),
          borrow: u(r.debt.borrow),
          debtAfter: u(r.debt.after),
          ltv: p(r.ltv),
          safeLtv: p(r.safeLtv),
          liquidationLtv: p(r.lltv),
          safeBorrow: u(r.safeBorrow),
          raw: { collateralAdded: r.collateral.added, collateralTotal: r.collateral.total, price: r.collateral.price, debtAfter: r.debt.after, ltv: r.ltv, safeLtv: r.safeLtv, lltv: r.lltv },
        },
        floating: { rateNow: p(r.floating.apr), termCostIfItNeverMoved: u(r.floating.cost) },
        lock: { available: r.lock.available, reason: r.lock.reason, pool: r.lock.pool, fixedRate: p(r.lock.rate), maxRate: p(r.lock.maxRate), fee: u(r.lock.fee), margin: u(r.lock.margin), termCost: u(r.lock.cost) },
        note: r.fixed ? "Send the calls in order, as one batch or one by one. One by one, estimate each call's gas only after the call before it has landed, and send it with a quarter more plus 60,000: the same call costs more a block later." : a.borrowOnly ? "Borrow only: this loan floats at Morpho's rate. No lock is in the calls." : "No calls: Annum has no rate for this loan yet. Wait, or ask again with borrowOnly to borrow at the floating rate.",
        calls: r.calls.map((c) => ({ step: c.step, chainId: c.chainId, to: c.to, data: c.data, value: c.value.toString(), description: c.description })),
      };
    }),
  );

  server.registerTool("prepare_earn", { title: "Prepare: earn a fixed rate", description: "Unsigned transactions that deposit USDG into Morpho with its rate locked for the term: an approval if needed, then the deposit. Never sends anything.", inputSchema: { market: id32, term, wallet: addr, amount: usdg("amount"), minRate: pct("the least fixed rate to accept").optional(), autoRoll: z.boolean().optional() } }, (a) =>
    run(async () => {
      const amount = parseUsdg(a.amount);
      const q = await annum.quoteEarn({ market: a.market, term: a.term, amount });
      const min = a.minRate ? parseRate(a.minRate) : q.fixedRate ? slip(BigInt(q.fixedRate as string), false) : null;
      if (min === null) throw new Error(`no fixed rate to protect: ${q.reason ?? "quote unavailable"}`);
      const txs = await annum.prepareEarn({ pool: poolOf(a.market, "supply", a.term), amount, minRate: min, wallet: a.wallet as `0x${string}`, autoRoll: a.autoRoll });
      return { chainId: 4663, quote: readable(q), minRate: formatRate(min), transactions: txJson(txs) };
    }),
  );

  server.registerTool("prepare_cap", { title: "Prepare: buy a rate cap", description: "Unsigned transactions that buy a cap on Morpho's borrow rate: an approval if needed, then the purchase, capped at the quoted cost plus a margin. Never sends anything.", inputSchema: { market: id32, term, wallet: addr, notional: usdg("notional"), strike: pct("strike") } }, (a) =>
    run(async () => {
      const notional = parseUsdg(a.notional);
      const strike = parseRate(a.strike);
      const q = await annum.quoteCap({ market: a.market, term: a.term, notional, strike });
      if (!q.available) throw new Error(`no cap price: ${q.reason}`);
      const cost = BigInt(q.cost as string);
      const txs = await annum.prepareCap({ pool: poolOf(a.market, "borrow", a.term), notional, strike, maxCost: cost + cost / 50n + 1n, wallet: a.wallet as `0x${string}` });
      return { chainId: 4663, quote: readable(q), transactions: txJson(txs) };
    }),
  );

  server.registerTool("positions", { title: "A wallet's positions", description: "Every lock, swap, earn position and cap a wallet holds or held, and its limit orders.", inputSchema: { wallet: addr } }, ({ wallet }) => run(() => annum.walletPositions(wallet)));

  server.registerTool("position", { title: "One position", description: "One swap with its live figures: equity at the market, maintenance margin, what closing now would pay, and the loan it covers for a lock.", inputSchema: { id: z.number().int().min(1) } }, ({ id }) => run(() => annum.position(id)));

  server.registerTool("prepare_close", { title: "Prepare: close a position", description: "An unsigned transaction that closes a swap or earn position at the market (an early exit), accepting an unwind rate no worse than given.", inputSchema: { id: z.number().int().min(1), to: addr, worstRate: pct("the worst unwind rate to accept").optional() } }, ({ id, to, worstRate }) =>
    run(async () => {
      const p = (await annum.position(id)) as { pay_fixed: number; live: { close: { unwindRate: string } | null } | null };
      const ur = p.live?.close ? BigInt(p.live.close.unwindRate) : null;
      const payer = p.pay_fixed === 1;
      const limit = worstRate ? parseRate(worstRate) : ur === null ? (payer ? 0n : 2n ** 255n) : slip(ur, !payer);
      return { chainId: 4663, transactions: txJson(await annum.prepareClose(BigInt(id), limit, to as `0x${string}`)) };
    }),
  );

  server.registerTool("prepare_settings", { title: "Prepare: renewal and loss limit", description: "An unsigned transaction that turns auto-renewal on or off, sets the worst renewal rate and the loss limit of a swap.", inputSchema: { id: z.number().int().min(1), autoRoll: z.boolean(), rollLimit: pct("renew only at or better than this rate (empty: any rate)").optional(), lossLimit: usdg("close at the market once the loss reaches this") } }, (a) =>
    run(async () => ({ chainId: 4663, transactions: txJson(await annum.prepareSettings(BigInt(a.id), a.autoRoll, a.rollLimit ? parseRate(a.rollLimit) : 0n, parseUsdg(a.lossLimit))) })),
  );

  // ---------- Principal and Yield (phase one) ----------

  const seriesAddr = z.string().regex(/^0x[0-9a-fA-F]{40}$/).describe("a series address (from list_series)");
  const seriesLine = (s: SeriesView) => ({
    series: s.address,
    market: s.market,
    collateral: s.collateralSymbol,
    maturity: s.maturity,
    ends: s.date,
    kind: s.kind,
    matured: s.matured,
    splitsPaused: s.paused,
    principalToken: s.principal,
    yieldToken: s.address,
    principalSupply: `${formatUsdg(BigInt(s.principalSupply))} USDG`,
    deposit: `${formatUsdg(BigInt(s.totalAssets))} USDG`,
    impliedRate: s.implied.rate === null ? null : formatRate(BigInt(s.implied.rate)),
    impliedSource: s.implied.source,
    principalWorthPerUsdg: s.principalPrice === null ? null : formatFixed(BigInt(s.principalPrice), 6),
    feed: s.feed,
  });

  server.registerTool("list_series", { title: "Principal and Yield series", description: "Every Principal and Yield series: each splits a Morpho USDG deposit into a Principal token (one USDG at maturity) and a Yield token (all the floating interest until then). One series per market for each month-end and quarter-end in the schedule. With each: maturity, supply, the deposit, and the implied fixed rate with its source. The implied rate is not a market price: it comes from Annum's supply-side rate pools for the time left (or Morpho's own 6 hour average when no pool has a price).", inputSchema: { market: id32.optional() } }, ({ market }) =>
    run(async () => {
      const l = await annum.series();
      const rows = l.series.filter((s) => !market || s.market.toLowerCase() === market.toLowerCase());
      return { deployed: l.deployed, schedule: (l.schedule.length ? l.schedule : seriesSchedule(Math.floor(Date.now() / 1000))).map((t) => ({ maturity: t, ends: seriesDate(t), kind: seriesKind(t) })), series: rows.map(seriesLine) };
    }),
  );

  server.registerTool("implied_rate", { title: "A series' implied fixed rate", description: "One series' implied fixed rate now (the same number its AggregatorV3 feed answers), where it comes from (pools: the supply pools for the two terms around the time left, on a line; nearest pool; morpho average: Morpho's 6 hour average supply rate), what a unit of Principal and of Yield are worth at it, and its history an hour at a time. It is derived from Annum's rate pools, not a market price for the tokens.", inputSchema: { series: seriesAddr } }, ({ series }) =>
    run(async () => {
      const s = await annum.seriesOne(series);
      return { ...seriesLine(s), history: s.history.map((p) => ({ ts: p.ts, rate: p.rate === null ? null : formatRate(BigInt(p.rate)), source: p.source })) };
    }),
  );

  server.registerTool("quote_split", { title: "Quote: split into Principal and Yield", description: "What splitting an amount of USDG into a series gives: equal Principal and Yield (to a unit of rounding), what each is worth today at the implied rate, and the interest the Yield would collect to maturity if Morpho's supply rate averaged that rate (an expectation, never a promise).", inputSchema: { series: seriesAddr, amount: usdg("amount to split") } }, ({ series, amount }) =>
    run(async () => readable((await annum.quoteSplit({ series, amount: parseUsdg(amount) })) as unknown as Record<string, unknown>)),
  );

  server.registerTool("series_positions", { title: "A wallet's Principal and Yield", description: "Every series where a wallet holds Principal or Yield or has unclaimed interest: the amounts, the interest it can claim now, and what its Principal redeems for.", inputSchema: { wallet: addr } }, ({ wallet }) =>
    run(async () => {
      const h = await annum.walletSeries(wallet);
      return { wallet, holdings: h.holdings.map((x) => ({ series: x.series, ends: x.date, matured: x.matured, principal: `${formatUsdg(BigInt(x.principal))}`, yield: `${formatUsdg(BigInt(x.yield))}`, claimableInterest: `${formatUsdg(BigInt(x.claimable), 6)} USDG`, principalRedeemsFor: `${formatUsdg(BigInt(x.principalAssets))} USDG`, raw: x })) };
    }),
  );

  server.registerTool("prepare_split", { title: "Prepare: split into Principal and Yield", description: "Unsigned transactions that deposit USDG into the series' Morpho market and mint equal Principal and Yield to the wallet: a USDG approval if needed, then the split. Never sends anything.", inputSchema: { series: seriesAddr, wallet: addr, amount: usdg("amount to split") } }, (a) =>
    run(async () => {
      const amount = parseUsdg(a.amount);
      const q = await annum.quoteSplit({ series: a.series, amount });
      if (!q.available) throw new Error(`no split: ${q.reason ?? "not available"}`);
      return { chainId: 4663, quote: readable(q as unknown as Record<string, unknown>), transactions: txJson(await annum.prepareSplit({ series: a.series as `0x${string}`, amount, wallet: a.wallet as `0x${string}` })) };
    }),
  );

  server.registerTool("prepare_recombine", { title: "Prepare: recombine Principal and Yield", description: "An unsigned transaction that burns equal Principal and Yield of a series and pays their USDG back, with all the wallet's unclaimed interest. Works at any time. Never sends anything.", inputSchema: { series: seriesAddr, to: addr, amount: usdg("Principal and Yield to recombine, each") } }, (a) =>
    run(async () => ({ chainId: 4663, transactions: txJson(await annum.prepareRecombine({ series: a.series as `0x${string}`, amount: parseUsdg(a.amount), to: a.to as `0x${string}` })) })),
  );

  server.registerTool("prepare_redeem", { title: "Prepare: redeem Principal", description: "From maturity: an unsigned transaction that redeems Principal straight to USDG, one USDG a unit (plus Morpho's interest since maturity). Never sends anything.", inputSchema: { series: seriesAddr, to: addr, amount: usdg("Principal to redeem") } }, (a) =>
    run(async () => ({ chainId: 4663, transactions: txJson(await annum.prepareRedeem({ series: a.series as `0x${string}`, amount: parseUsdg(a.amount), to: a.to as `0x${string}` })) })),
  );

  server.registerTool("prepare_claim_interest", { title: "Prepare: claim the Yield's interest", description: "An unsigned transaction that pays out, as USDG, all the interest a wallet's Yield in a series has collected so far. Never sends anything.", inputSchema: { series: seriesAddr, to: addr } }, (a) =>
    run(async () => ({ chainId: 4663, transactions: txJson(await annum.prepareClaimInterest({ series: a.series as `0x${string}`, to: a.to as `0x${string}` })) })),
  );

  server.registerTool("vaults", { title: "Liquidity vaults", description: "Each liquidity vault: what it holds and where, fees earned, how its share price moved, what could be withdrawn now, and the loss its pools are sized to absorb.", inputSchema: {} }, () => run(() => annum.vaults()));

  server.registerTool("burns", { title: "Burn log", description: "Every buy-and-burn of the token: ETH spent, tokens burned, total supply, and when the next burn is due.", inputSchema: {} }, () => run(() => annum.burns()));

  server.registerTool("engine_status", { title: "Engine status", description: "Whether the Annum engine is current: the rate board, the history, Annum's contracts, and each keeper's last run.", inputSchema: {} }, () => run(() => annum.health()));

  return server;
}
