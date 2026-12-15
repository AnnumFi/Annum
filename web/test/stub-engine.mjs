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

const row = (id, symbol, borrow, supplied) => ({
  id,
  collateral: { token: "0x" + "11".repeat(20), symbol, decimals: 18 },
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

export const BOARD = { at: NOW, block: "137000000", window: 21_600, rows: [row(MARKET, "TESTA", 4.25, 200_000_000_000_000), row(MARKET_2, "TESTB", 6.5, 50_000_000_000_000)] };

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
    if (p === "/api/board") return send(200, BOARD);
    if (p === "/api/markets") return send(200, { count: 518, live: 73, markets: BOARD.rows.map(market) });
    if ((m = p.match(/^\/api\/markets\/(0x[0-9a-f]{64})$/))) return known(m[1]) ? send(200, { market: market(known(m[1])), rate: known(m[1]), history: { from: NOW - 190 * DAY, accruals: 554_000 } }) : send(404, { error: "not found" });
    if ((m = p.match(/^\/api\/markets\/(0x[0-9a-f]{64})\/history$/))) return known(m[1]) ? send(200, history(m[1])) : send(404, { error: "not found" });
    if (p === "/api/lookback") return send(200, lookback(q.get("market"), Number(q.get("days") || 30)));
    if (p === "/api/curve") return send(200, { market: q.get("market"), deployed: false, average: { borrow: pct(4.27), supply: pct(3.84) }, terms: [7, 30, 90, 180].map((days) => ({ days, borrow: null, supply: null })) });
    if (p === "/api/pools") return send(200, { deployed: false, pools: [] });
    if (p === "/api/vaults") return send(200, { deployed: false, vaults: [] });
    if (p === "/api/burns") return send(200, { deployed: false, token: null, burns: [] });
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
