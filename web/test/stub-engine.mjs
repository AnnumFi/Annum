// A stand-in for the engine in tests: the engine's own JSON shapes (docs/API.md) with fixed test values, so the
// site can be checked page by page without a chain. Used only by the tests in this folder.
import { createServer } from "node:http";

const NOW = Math.floor(Date.now() / 1000);
const DAY = 86_400;
export const MARKET = "0x" + "ab".repeat(32);
export const MARKET_2 = "0x" + "cd".repeat(32);
export const UNKNOWN_MARKET = "0x" + "ef".repeat(32);
const WAD = 10n ** 18n;
const pct = (p) => ((BigInt(Math.round(p * 1e6)) * WAD) / 100_000_000n).toString();

// the two test markets take the NVDA and SPY stock tokens as collateral, so the loan desk has markets to offer
export const NVDA = "0xd0601ce157db5bdc3162bbac2a2c8af5320d9eec";
export const SPY = "0x117cc2133c37b721f49de2a7a74833232b3b4c0c";
export const SWAPS = "0x00000000000000000000000000000000000000a5";
const row = (id, symbol, borrow, supplied, token) => ({
  id,
  collateral: { token, symbol, decimals: 18 },
  lltv: pct(91.5),
  irm: "0x2bd3d5965b26b51814ac95127b2b80dd6ccc0fa1",
  borrowApr: pct(borrow),
  supplyApr: pct(borrow * 0.9),
  avgBorrowApr: pct(borrow + 0.02),
  avgSupplyApr: pct(borrow * 0.9 + 0.02),
  avgSpan: 21_700,
  avgReady: true,
  utilization: pct(90),
  supplied: String(supplied),
  borrowed: String(Math.floor(supplied * 0.9)),
  borrowIndex: "1019954625694649679",
  supplyIndex: "1017748567136684061",
  fee: "0",
  realized: { day: pct(borrow - 0.01), week: pct(borrow + 0.01), month: pct(borrow + 0.07) },
});

export const BOARD = { at: NOW, block: "137000000", window: 21_600, rows: [row(MARKET, "TESTA", 4.25, 200_000_000_000_000, NVDA), row(MARKET_2, "TESTB", 6.5, 50_000_000_000_000, SPY)] };

const market = (r) => ({ id: r.id, loanToken: "0x5fc5360d0400a0fd4f2af552add042d716f1d168", collateral: { ...r.collateral, name: r.collateral.symbol }, oracle: "0x" + "22".repeat(20), irm: r.irm, lltv: r.lltv, createdBlock: 45_057, live: true, supplied: r.supplied, borrowed: r.borrowed, utilization: r.utilization, fee: "0" });

// 95 daily points whose index grows at a rate that wanders between about 4% and 6% a year
function history(id) {
  const points = [];
  let index = 10n ** 18n;
  for (let i = 95; i >= 0; i--) {
    const apr = 4 + 2 * Math.abs(Math.sin(i / 7));
    index += (index * BigInt(Math.round(apr * 1e4)) * BigInt(DAY)) / (1_000_000n * 31_536_000n);
    points.push({ ts: NOW - i * DAY, borrowIndex: index.toString(), supplyIndex: index.toString(), rate: "1585489599", borrowed: "1000000000000", supplied: "1100000000000" });
  }
  return { id, bucket: "day", points };
}

// the second market is younger: its history covers 120 days, so a longer lookback covers those and says so
const HISTORY_DAYS = { [MARKET_2]: 120 };
function lookback(marketId, days) {
  const covered = Math.min(days, HISTORY_DAYS[marketId] ?? 400);
  const partial = covered < days;
  const path = [];
  for (let i = 1; i <= covered; i++) path.push({ ts: NOW - (covered - i) * DAY, floating: String(i * 120_000_000), locked: String(i * 115_000_000) });
  const from = NOW - covered * DAY;
  const note = partial ? { note: `This market's history starts on ${new Date(from * 1000).toISOString().slice(0, 10)}, so this covers ${covered} days, not ${days}.` } : {};
  return { market: marketId, days, available: true, partial, coveredDays: covered, ...note, from, notional: "1000000000000", lockRate: pct(4.2), lockRateSource: "time-averaged rate", realizedApr: pct(4.38), floatingCost: String(covered * 120_000_000), lockedCost: String(covered * 115_000_000), saved: String(covered * 5_000_000), path };
}

const NOT_DEPLOYED = "Annum's contracts are not deployed yet";
const KEEPERS = ["poke", "settle", "liquidate", "stop", "orders", "vaults", "burn"].map((name) => ({ name, on: false, everySeconds: 60, lastRunAt: null, lastOkAt: null, lastDetail: null, lastError: null }));
const slots = Array.from({ length: 96 }, (_, i) => (i < 60 ? null : 1));

// five vaults, deployed and empty, as on the day the contracts went live
const VAULTS = ["USDe", "syrupUSDG", "mGLO", "mGLO-2", "spUSDG"].map((s, i) => ({ vault: "0x" + String(i + 1).repeat(40), name: `Annum Liquidity, ${s} market`, symbol: `aLIQ-${s}`, totalAssets: "0", totalSupply: "0", sharePrice: "1000000", available: "0", idleBps: 1000, depositsPaused: false, pastGrowth: { week: null, month: null }, risk: { stressLoss: "0" }, fees: { week: "0", month: "0" }, pools: [] }));

/** `pooled.on` adds a dollar market Annum has rate pools for, as the first row of the board, the way USDe / USDG
 *  stands on the real one. Off, no market has a pool and the board is the two stock token markets. */
export const pooled = { on: false };
export const MARKET_3 = "0x" + "9a".repeat(32);
export const USDE = "0x5d3a1ff2b6bab83b63cd9ad0787074081a52ef34";
const POOLED_ROW = row(MARKET_3, "USDe", 3.95, 280_000_000_000_000, USDE);
const POOLS = [7, 30, 90, 180].flatMap((d) => [0, 1].map((side) => ({ id: "0x" + String(d).padStart(62, "0") + "0" + side, market: MARKET_3, side, term: d * DAY, collateralSymbol: "USDe", mid: null, ready: false, capacity: "0", value: "0", free: "0", imbalance: "0" })));

/** `live.on` turns the stub into an engine whose contracts are deployed: the first market's pools quote a fixed rate,
 *  the second market's pool has no liquidity. Off, nothing is deployed, as before a launch. */
export const live = { on: false };

/** Principal and Yield: `live.on` (or `series.on` alone) gives the first market two open series and one matured,
 *  and a wallet that holds some of each; off, no series exists yet. */
export const series = { on: false };
export const SERIES_1 = "0x" + "5e".repeat(20);
export const SERIES_2 = "0x" + "5f".repeat(20);
const SERIES_OLD = "0x" + "5d".repeat(20);
const monthEnd = (k) => { const d = new Date(NOW * 1000); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + k, 1) / 1000; };
const seriesRow = (address, maturity, matured, rate) => ({
  address, market: MARKET, collateralSymbol: "TESTA", maturity, date: new Date((maturity - 1) * 1000).toUTCString().slice(5, 16).replace(/^0/, ""),
  kind: new Date(maturity * 1000).getUTCMonth() % 3 === 0 ? "quarterly" : "monthly", principal: "0x" + address.slice(4) + "01", feed: "0x" + address.slice(4) + "02",
  name: "Annum Yield, TESTA market", symbol: "YT-TESTA", matured, paused: false, principalSupply: "250000000000", yieldSupply: "250000000000", totalAssets: "251200000000", index: "1004800000000000000", maturityIndex: matured ? "1004800000000000000" : "0",
  implied: { rate: matured ? null : pct(rate), source: matured ? "none" : "morpho average", ready: !matured }, principalPrice: matured ? "1000000" : "996512",
});
const SERIES = () => ({ deployed: true, at: NOW, factory: "0x" + "fa".repeat(20), implied: "0x" + "fb".repeat(20), schedule: [monthEnd(1), monthEnd(2), monthEnd(3)], series: [seriesRow(SERIES_OLD, monthEnd(0), true, 0), seriesRow(SERIES_1, monthEnd(1), false, 3.84), seriesRow(SERIES_2, monthEnd(3), false, 3.86)] });
const HOLDINGS = (w) => ({ wallet: w, holdings: [
  { series: SERIES_1, market: MARKET, maturity: monthEnd(1), date: "end of month", matured: false, principal: "1000000000", yield: "1000000000", claimable: "1234567", principalAssets: "999999999" },
  { series: SERIES_OLD, market: MARKET, maturity: monthEnd(0), date: "end of month", matured: true, principal: "500000000", yield: "500000000", claimable: "0", principalAssets: "500100000" },
] });

/** The stats page's three reads. `practice.on` gives the practice counter some trades; off, it is a fresh counter at
 *  zero. Every practice event the site posts lands in `practice.events`, as the engine would receive it. */
export const practice = { on: false, events: [] };
const STATS_RATES = {
  at: NOW,
  feeds: 16,
  answering: 0,
  from: NOW - 7 * DAY,
  markets: [[MARKET, "TESTA", 4.25], [MARKET_2, "TESTB", 6.5]].map(([id, sym, b], k) => ({
    id,
    symbol: sym,
    label: sym,
    borrowApr: pct(b),
    supplyApr: pct(b * 0.9),
    avgBorrowApr: pct(b + 0.02),
    avgSupplyApr: pct(b * 0.9 + 0.02),
    terms: [7, 30, 90, 180].map((days) => {
      const at = (side) => ({ feed: "0x" + String(k + 1) + String(days).padStart(3, "0") + String(side).repeat(36), pool: "0x" + String(days).padStart(62, "0") + String(k) + side, description: "Annum expected rate", rate: pct(side ? b * 0.9 + 0.02 : b + 0.02), ready: false, rateAt: NOW - 12, readAt: NOW - 30, answer: null, answeredAt: null });
      return { days, borrow: at(0), supply: at(1), history: { borrow: Array.from({ length: 48 }, (_, i) => ({ ts: NOW - (47 - i) * 3600, rate: pct(b + 0.02 + Math.sin(i / 5) * 0.03) })), supply: [] } };
    }),
    floating: Array.from({ length: 56 }, (_, i) => ({ ts: NOW - (55 - i) * 10_800, borrow: pct(b + Math.sin(i / 3) * 0.4), supply: pct(b * 0.9 + Math.sin(i / 3) * 0.3) })),
  })),
};
const STATS_DOWNLOADS = {
  at: NOW,
  through: new Date((NOW - DAY) * 1000).toISOString().slice(0, 10),
  packages: [["annum-sdk", "sdk", 318], ["annum-mcp", "mcp", 317]].map(([name, what, n]) => ({
    name, what, version: "0.2.0", publishedAt: new Date((NOW - 2 * DAY) * 1000).toISOString(), total: n, week: n,
    daily: Array.from({ length: 30 }, (_, i) => ({ day: new Date((NOW - (30 - i) * DAY) * 1000).toISOString().slice(0, 10), downloads: i === 29 ? n : 0 })),
  })),
};
function statsPractice() {
  const on = practice.on;
  const hourStart = Math.floor(NOW / 3600) * 3600 - 23 * 3600;
  const dayStart = Math.floor(NOW / DAY) * DAY - 29 * DAY;
  return {
    at: NOW,
    trades: on ? { today: 4, week: 11, all: 27 } : { today: 0, week: 0, all: 0 },
    open: on ? 9 : 0,
    ended: on ? { closed: 12, settled: 5, liquidated: 1 } : { closed: 0, settled: 0, liquidated: 0 },
    byKind: on ? { lock: 15, earn: 8, cap: 4 } : { lock: 0, earn: 0, cap: 0 },
    byTerm: [7, 30, 90, 180].map((days, i) => ({ days, trades: on ? [5, 13, 6, 3][i] : 0 })),
    bySize: { 100: 0, "1k": on ? 10 : 0, "10k": on ? 17 : 0, "100k": 0, "1m": 0 },
    popular: on ? [{ market: MARKET, days: 30, trades: 9 }, { market: MARKET_2, days: 90, trades: 4 }] : [],
    hourly: Array.from({ length: 24 }, (_, i) => ({ ts: hourStart + i * 3600, trades: on && i > 19 ? 1 : 0 })),
    daily: Array.from({ length: 30 }, (_, i) => ({ ts: dayStart + i * DAY, trades: on && i > 20 ? 3 : 0 })),
  };
}

export function startStub(port = 0) {
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://stub");
    const p = url.pathname;
    const q = url.searchParams;
    const send = (status, body) => {
      res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
      res.end(JSON.stringify(body));
    };
    const known = (id) => BOARD.rows.find((r) => r.id === id);
    let m;
    if (p === "/api/stream") {
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store" });
      res.write(": open\n\n");
      return;
    }
    if (p === "/api/practice" && req.method === "POST") {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        try {
          practice.events.push({ body: JSON.parse(body), headers: { ...req.headers } });
        } catch {}
        send(200, { ok: true, counted: true });
      });
      return;
    }
    if (p === "/api/stats/rates") return send(200, STATS_RATES);
    if (p === "/api/series") return send(200, live.on || series.on ? SERIES() : { deployed: false, at: null, factory: null, implied: null, schedule: [], series: [] });
    if (p === "/api/quote/split") {
      const amount = q.get("amount") || "0";
      if (!(live.on || series.on)) return send(200, { available: false, reason: "Principal and Yield are not deployed yet", series: q.get("series"), amount, maturity: 0, secondsLeft: 0 });
      const minted = String(BigInt(amount) - 1n);
      return send(200, { available: true, series: q.get("series"), amount, minted, maturity: monthEnd(1), secondsLeft: monthEnd(1) - NOW, impliedRate: pct(3.84), impliedSource: "morpho average", principalValue: String((BigInt(minted) * 996512n) / 1000000n), yieldValue: String(BigInt(minted) - (BigInt(minted) * 996512n) / 1000000n), expectedInterest: String((BigInt(minted) * 3488n) / 1000000n) });
    }
    if ((m = p.match(/^\/api\/wallet\/(0x[0-9a-fA-F]{40})\/series$/))) return send(200, live.on || series.on ? HOLDINGS(m[1].toLowerCase()) : { wallet: m[1].toLowerCase(), holdings: [] });
    if (p === "/api/stats/downloads") return send(200, STATS_DOWNLOADS);
    if (p === "/api/stats/practice") return send(200, statsPractice());
    if (p === "/api/board") return send(200, pooled.on ? { ...BOARD, rows: [POOLED_ROW, ...BOARD.rows] } : BOARD);
    if (p === "/api/markets") return send(200, { count: 518, live: 73, markets: BOARD.rows.map(market) });
    if ((m = p.match(/^\/api\/markets\/(0x[0-9a-f]{64})$/))) return known(m[1]) ? send(200, { market: market(known(m[1])), rate: known(m[1]), history: { from: NOW - 190 * DAY, accruals: 554_000 } }) : send(404, { error: "not found" });
    if ((m = p.match(/^\/api\/markets\/(0x[0-9a-f]{64})\/history$/))) return known(m[1]) ? send(200, history(m[1])) : send(404, { error: "not found" });
    if (p === "/api/lookback") return send(200, lookback(q.get("market"), Number(q.get("days") || 30)));
    if (p === "/api/curve") return send(200, { market: q.get("market"), deployed: false, average: { borrow: pct(4.27), supply: pct(3.84) }, terms: [7, 30, 90, 180].map((days) => ({ days, borrow: null, supply: null })) });
    if (p === "/api/pools" && pooled.on) return send(200, { deployed: true, pools: POOLS });
    if (p === "/api/pools") return send(200, { deployed: false, pools: [] });
    if (p === "/api/vaults" && live.on) return send(200, { deployed: true, vaults: VAULTS });
    if (p === "/api/vaults") return send(200, { deployed: false, vaults: [] });
    if (p === "/api/burns") return send(200, { deployed: false, token: null, burns: [] });
    if (p === "/api/contracts" && live.on) return send(200, { chainId: 4663, deployed: true, contracts: { timelock: null, rates: null, margin: null, pools: null, swaps: SWAPS, caps: null, orders: null, lens: null, splitter: null, burnPot: null, vaults: [], feeds: [] }, startBlock: "1" });
    if (p === "/api/quote/lock" && live.on) {
      const days = Number(q.get("term") || 30);
      const n = BigInt(q.get("notional") || "0");
      const year = 365n;
      const out = { market: q.get("market"), term: days * DAY, wallet: null, debt: null, notional: n.toString(), todayApr: pct(4.25), avgApr: pct(4.27), costAtToday: ((n * 425n * BigInt(days)) / (10_000n * year)).toString(), initialMargin: ((n * BigInt(days)) / (10n * year) + n / 500n + 2n).toString() };
      if (q.get("market") !== MARKET) return send(200, { ...out, available: false, reason: "NoLiquidity()" });
      const fee = (n * 20n * BigInt(days)) / (10_000n * year) + 1n;
      return send(200, { ...out, available: true, pool: "0x" + "70".repeat(32), lockedRate: pct(4.4), fee: fee.toString(), lockedCost: ((n * 440n * BigInt(days)) / (10_000n * year) + fee).toString(), saving: "0" });
    }
    // deployed, and the second market's pools hold nothing: the pools answer NoLiquidity, the caps contract NotReady
    if (p === "/api/quote/earn" && live.on && q.get("market") !== MARKET) return send(200, { market: q.get("market"), term: Number(q.get("term") || 30) * DAY, amount: q.get("amount"), todaySupplyApr: pct(5.85), avgSupplyApr: pct(5.87), atTodayRate: "10048082191", available: false, reason: 'The contract function "earnQuote" reverted with the following signature:\n0xc301e07e' });
    if (p === "/api/quote/cap" && live.on && q.get("market") !== MARKET) return send(200, { market: q.get("market"), term: Number(q.get("term") || 30) * DAY, notional: q.get("notional"), strike: q.get("strike"), band: pct(25), todayApr: pct(6.5), avgApr: pct(6.52), available: false, reason: "NotReady", model: { forward: pct(6.52), vol: pct(10), premiumRate: "3363428162493595", premium: "6911154", maxPayout: "513698631", note: "the cap contract's formula on the time-averaged rate, before any pool trades; not a price anyone can buy at" }, scenarios: [] });
    if (p === "/api/contracts") return send(200, { chainId: 4663, deployed: false, contracts: { timelock: null, rates: null, margin: null, pools: null, swaps: null, caps: null, orders: null, lens: null, splitter: null, burnPot: null, vaults: [], feeds: [] }, startBlock: "0" });
    if (p === "/api/health") return send(200, { ok: true, engine: { startedAt: NOW - 3600, version: "test", lastBoardAt: NOW - 3, lastError: null }, history: { throughBlock: "137000000", chainHead: "137000004", behindBlocks: "4", caughtUp: true, lastError: null }, markets: { usdg: 518, live: 73, tracked: 2 }, keepers: KEEPERS, stream: { clients: 0 } });
    if (p === "/api/uptime") return send(200, { at: NOW, hours: 24, slotSeconds: 900, since: NOW - 9 * 3600, everySeconds: 60, rows: ["engine", "rate board", "rate history"].map((name, i) => ({ kind: i ? "source" : "engine", name, uptime: 1, checks: 540, slots, incidents: [] })) });
    if (p === "/api/keepers") return send(200, { keepers: KEEPERS, wallets: [{ roles: ["keeper", "burn"], address: "0x00000000000000000000000000000000000a11ce", ethWei: "41500000000000000", readAt: NOW - 20, low: false }, { roles: ["spare"], address: "0x0000000000000000000000000000000000000b0b", ethWei: "1200000000000000", readAt: NOW - 20, low: true }] });
    if (p === "/api/quote/lock") return send(200, { market: q.get("market"), term: Number(q.get("term") || 30) * DAY, wallet: null, debt: null, notional: q.get("notional"), todayApr: pct(4.25), avgApr: pct(4.27), costAtToday: "87328767", initialMargin: "255479453", available: false, reason: NOT_DEPLOYED });
    if (p === "/api/quote/earn") return send(200, { market: q.get("market"), term: Number(q.get("term") || 30) * DAY, amount: q.get("amount"), todaySupplyApr: pct(3.82), avgSupplyApr: pct(3.84), atTodayRate: "10031397260", available: false, reason: NOT_DEPLOYED, model: { fixedRate: pct(3.84), atEnd: "10031561643", note: "the time-averaged supply rate before any pool trades and before the fee; not a rate anyone can lock" } });
    if (p === "/api/quote/cap") return send(200, { market: q.get("market"), term: Number(q.get("term") || 30) * DAY, notional: q.get("notional"), strike: q.get("strike"), band: pct(25), todayApr: pct(4.25), avgApr: pct(4.27), available: false, reason: NOT_DEPLOYED, model: { forward: pct(4.27), vol: pct(10), premiumRate: "3363428162493595", premium: "6911154", maxPayout: "513698631", note: "the cap contract's formula on the time-averaged rate, before any pool trades; not a price anyone can buy at" }, scenarios: [{ averageRate: pct(4.27), payout: "0" }, { averageRate: q.get("strike"), payout: "0" }] });
    if ((m = p.match(/^\/api\/wallet\/(0x[0-9a-fA-F]{40})\/loans$/))) return send(200, { wallet: m[1].toLowerCase(), loans: [{ market: MARKET, borrowShares: "1", debt: "3412345678", collateral: "5", borrowApr: pct(4.25), collateralSymbol: "TESTA" }] });
    if ((m = p.match(/^\/api\/wallet\/(0x[0-9a-fA-F]{40})\/positions$/))) return send(200, { wallet: m[1].toLowerCase(), positions: [], orders: [] });
    send(404, { error: "not found" });
  });
  return new Promise((r) => server.listen(port, "127.0.0.1", () => r({ server, port: server.address().port })));
}
