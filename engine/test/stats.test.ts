import { afterEach, describe, expect, it } from "vitest";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { openDb } from "../src/db.js";
import { loadConfig } from "../src/config.js";
import { Engine } from "../src/engine.js";
import { startApi } from "../src/api/server.js";
import { parsePracticeEvent, PracticeLimiter, practiceStats, recordPracticeEvent, type PracticeEvent } from "../src/stats/practice.js";
import { packageDownloads } from "../src/stats/downloads.js";
import { ratesView } from "../src/stats/rates.js";
import { recordCurve } from "../src/annum/views.js";

const M = "0x" + "ab".repeat(32);
const M2 = "0x" + "cd".repeat(32);
const NOW = 1_797_000_000;
const ev = (o: Partial<PracticeEvent> = {}): PracticeEvent => ({ ref: "0123456789abcdef", action: "opened", kind: "lock", market: M, days: 30, size: "10k", ...o });
const known = (id: string) => id === M || id === M2;

describe("practice events: what is accepted", () => {
  it("takes the six fields and nothing about the visitor", () => {
    const e = parsePracticeEvent({ ...ev(), wallet: "0x" + "11".repeat(20), ip: "1.2.3.4" });
    expect(e).toEqual(ev());
    expect(Object.keys(e as object).sort()).toEqual(["action", "days", "kind", "market", "ref", "size"]);
  });

  it("refuses anything outside the lists", () => {
    for (const bad of [null, [], "x", { ...ev(), ref: "nothex!" }, { ...ev(), ref: "abc" }, { ...ev(), action: "bought" }, { ...ev(), kind: "swap" }, { ...ev(), market: "0x12" }, { ...ev(), days: 31 }, { ...ev(), days: "30" }, { ...ev(), size: "5k" }]) {
      expect(typeof parsePracticeEvent(bad)).toBe("string");
    }
  });

  it("budgets each address and everyone together, per minute, in memory", () => {
    const l = new PracticeLimiter(3, 5);
    expect([1, 2, 3, 4].map(() => l.allow("a", 0))).toEqual([true, true, true, false]);
    expect(l.allow("b", 1)).toBe(true);
    expect(l.allow("c", 2)).toBe(true);
    expect(l.allow("d", 3)).toBe(false); // five allowed in this minute, all addresses together
    expect(l.allow("a", 61_000)).toBe(true);
  });
});

describe("practice events: what is kept and counted", () => {
  it("counts an opening once, an end only after its opening and once, and a settlement only after the term", () => {
    const db = openDb(":memory:");
    expect(recordPracticeEvent(db, ev(), known, NOW).kept).toBe(true);
    expect(recordPracticeEvent(db, ev(), known, NOW).kept).toBe(false);
    expect(recordPracticeEvent(db, ev({ market: "0x" + "ef".repeat(32) }), known, NOW).kept).toBe(false);
    expect(recordPracticeEvent(db, ev({ ref: "ffffffffffffffff", action: "closed" }), known, NOW).why).toBe("no opening for this ref");
    expect(recordPracticeEvent(db, ev({ action: "closed", days: 7 }), known, NOW).why).toBe("does not match its opening");
    expect(recordPracticeEvent(db, ev({ action: "settled" }), known, NOW + 86_400).why).toBe("the term is not over");
    expect(recordPracticeEvent(db, ev({ action: "closed" }), known, NOW + 60).kept).toBe(true);
    expect(recordPracticeEvent(db, ev({ action: "liquidated" }), known, NOW + 120).why).toBe("already ended");
    expect(recordPracticeEvent(db, ev({ ref: "1111111111111111", days: 7 }), known, NOW).kept).toBe(true);
    expect(recordPracticeEvent(db, ev({ ref: "1111111111111111", days: 7, action: "settled" }), known, NOW + 7 * 86_400).kept).toBe(true);
    const cols = (db.prepare("PRAGMA table_info(practice_events)").all() as { name: string }[]).map((c) => c.name);
    expect(cols).toEqual(["ref", "action", "kind", "market", "days", "size", "at"]);
  });

  it("counts today, the week, all time, the open ones, and fills every hour and day, at zero where nothing happened", () => {
    const db = openDb(":memory:");
    const empty = practiceStats(db, NOW);
    expect(empty.trades).toEqual({ today: 0, week: 0, all: 0 });
    expect(empty.hourly).toHaveLength(24);
    expect(empty.daily).toHaveLength(30);
    expect(empty.hourly.every((h) => h.trades === 0)).toBe(true);
    expect(empty.byTerm.map((t) => t.days)).toEqual([7, 30, 90, 180]);

    recordPracticeEvent(db, ev({ ref: "a".repeat(16) }), known, NOW - 10 * 86_400);
    recordPracticeEvent(db, ev({ ref: "b".repeat(16), kind: "earn", days: 90 }), known, NOW - 3 * 86_400);
    recordPracticeEvent(db, ev({ ref: "c".repeat(16), kind: "cap", market: M2 }), known, NOW - 60);
    recordPracticeEvent(db, ev({ ref: "d".repeat(16) }), known, NOW - 30);
    recordPracticeEvent(db, ev({ ref: "d".repeat(16), action: "closed" }), known, NOW - 20);
    const s = practiceStats(db, NOW);
    expect(s.trades.all).toBe(4);
    expect(s.trades.week).toBe(3);
    expect(s.trades.today).toBe(NOW % 86_400 >= 60 ? 2 : 0);
    // the 10 day old 30 day lock is still in its term; the closed one is not open
    expect(s.open).toBe(3);
    expect(s.byKind).toEqual({ lock: 2, earn: 1, cap: 1 });
    expect(s.byTerm.find((t) => t.days === 30)!.trades).toBe(3);
    expect(s.ended.closed).toBe(1);
    expect(s.hourly.reduce((a, h) => a + h.trades, 0)).toBe(2);
    expect(s.daily.reduce((a, d) => a + d.trades, 0)).toBe(4);
    expect(s.popular[0]).toEqual({ market: M, days: 30, trades: 2 });
  });
});

describe("npm downloads", () => {
  it("adds the total since publish, the last seven complete days and a daily series", async () => {
    const asked: string[] = [];
    const f = (async (u: string) => {
      asked.push(u);
      if (u.startsWith("https://registry.npmjs.org/")) return new Response(JSON.stringify({ time: { created: "2026-12-15T14:23:57.395Z" }, "dist-tags": { latest: "0.2.0" } }));
      if (u.includes("/downloads/range/")) return new Response(JSON.stringify({ downloads: Array.from({ length: 30 }, (_, i) => ({ day: `d${i}`, downloads: i === 29 ? 318 : i === 20 ? 5 : 0 })) }));
      if (u.includes("/downloads/point/")) return new Response(JSON.stringify({ downloads: 318 }));
      return new Response("{}", { status: 404 });
    }) as typeof fetch;
    const d = await packageDownloads("annum-sdk", "sdk", f, Date.parse("2026-12-16T12:00:00Z"));
    expect(d).toMatchObject({ name: "annum-sdk", version: "0.2.0", total: 318, week: 318 });
    expect(d.daily).toHaveLength(30);
    // through yesterday: npm publishes a day once it is over
    expect(asked.find((u) => u.includes("/point/"))).toContain("/point/2026-12-15:2026-12-15/annum-sdk");
    expect(asked.find((u) => u.includes("/range/"))).toContain("/range/2026-11-16:2026-12-15/annum-sdk");
  });

  it("answers an empty list rather than failing when npm does not answer", async () => {
    const e = new Engine({ cfg: { ...loadConfig({}), port: 0 }, client: {} as never, db: openDb(":memory:"), getLogs: async () => [] });
    e.fetchNpm = (async () => {
      throw new Error("offline");
    }) as typeof fetch;
    const r = e.routes().find(([re]) => re.test("/api/stats/downloads"))!;
    expect(await r[1]({} as never, new URL("http://x/api/stats/downloads"), [] as never)).toMatchObject({ packages: [] });
    await e.stop();
  });
});

describe("rates view", () => {
  it("sets each feed's pool rate beside Morpho's, with when it was read and an hourly history", async () => {
    const db = openDb(":memory:");
    const pools = "0x" + "77".repeat(20);
    db.prepare("INSERT INTO markets (id, loan_token, collateral_token, oracle, irm, lltv, created_block, created_tx, collateral_symbol) VALUES (?,?,?,?,?,?,?,?,?)").run(M, "0x1", "0x2", "0x3", "0x4", "1", 1, "0x5", "USDe");
    for (const [i, side] of [0, 1].entries()) {
      db.prepare("INSERT INTO feeds (address, pool, market, side, term, description, read_at) VALUES (?,?,?,?,?,?,?)").run("0x" + String(i + 1).repeat(40), "0x" + String(side + 5).repeat(64), M, side, 30 * 86_400, "Annum expected rate", NOW - 20);
      db.prepare("INSERT INTO annum_events (contract, name, tx, log_index, block, ts, args) VALUES (?,?,?,?,?,?,?)").run(pools, "PoolCreated", "0xt" + i, i, 1, 1, JSON.stringify({ id: "0x" + String(side + 5).repeat(64), market: M, side, term: 30 * 86_400 }));
    }
    // a market charging 4% a year for an hour, then 6% for two: one 3 hour block averages them by time, and a second
    // market accruing in the same blocks at other rates keeps its own figures
    const k0 = Math.floor((NOW - 6 * 3600) / 10_800) * 10_800;
    const acc = db.prepare("INSERT INTO accruals (market, block, log_index, ts, ts_exact, rate, interest, borrow_index, supply_index, tba, tsa) VALUES (?,?,?,?,0,?,'0','1','1',?,?)");
    const perSec = (pct: bigint) => ((pct * 10n ** 16n) / 31_536_000n).toString();
    acc.run(M, 1, 0, k0 + 1, perSec(4n), "900", "1000");
    acc.run(M, 2, 0, k0 + 3601, perSec(4n), "900", "1000");
    acc.run(M, 3, 0, k0 + 10_801 - 2, perSec(6n), "900", "1000");
    acc.run(M2, 2, 1, k0 + 3601, perSec(9n), "500", "1000");
    const mid = (n: bigint) => ({ multicall: async () => [{ status: "success", result: [n, false] }, { status: "success", result: [n - 10n ** 16n, false] }] });
    await recordCurve(db, mid(4n * 10n ** 16n) as never, { pools, feeds: [] } as never, NOW - 4000);
    await recordCurve(db, mid(5n * 10n ** 16n) as never, { pools, feeds: [] } as never, NOW - 30);
    const board = { at: NOW, block: "1", window: 21_600, rows: [{ id: M, collateral: { token: "0x2", symbol: "USDe", decimals: 18 }, borrowApr: "39000000000000000", supplyApr: "33000000000000000", avgBorrowApr: "1", avgSupplyApr: "1" }] } as never;
    const v = ratesView(db, board, NOW);
    expect(v.feeds).toBe(2);
    expect(v.answering).toBe(0);
    expect(v.markets).toHaveLength(1);
    const m = v.markets[0]!;
    expect(m.symbol).toBe("USDe");
    expect(m.label).toBe("USDe");
    expect(m.borrowApr).toBe("39000000000000000");
    expect(m.terms).toHaveLength(1);
    expect(m.terms[0]!.days).toBe(30);
    expect(m.terms[0]!.borrow).toMatchObject({ rate: "50000000000000000", ready: false, rateAt: NOW - 30, readAt: NOW - 20, answeredAt: null });
    expect(m.terms[0]!.supply!.rate).toBe("40000000000000000");
    expect(m.terms[0]!.history.borrow.map((p) => p.rate)).toEqual(["40000000000000000", "50000000000000000"]);
    // the first accrual's 4% held back to the start of the window, so every earlier block reads 4%
    const last = m.floating.at(-1)!;
    expect(last.ts).toBe(k0 + 10_800);
    expect(Number(last.borrow) / 1e16).toBeCloseTo((4 * 3600 + 6 * 7198) / (3600 + 7198), 1);
    expect(Number(last.supply) / Number(last.borrow)).toBeCloseTo(0.9, 3);
    expect(Number(m.floating[0]!.borrow) / 1e16).toBeCloseTo(4, 2);
    expect(m.floating.every((p, i) => i === 0 || p.ts > m.floating[i - 1]!.ts)).toBe(true);
  });
});

describe("engine API: the practice counter", () => {
  let server: Server | null = null;
  let engine: Engine | null = null;
  afterEach(async () => {
    await new Promise<void>((r) => (server ? server.close(() => r()) : r()));
    await engine?.stop();
    server = null;
    engine = null;
  });

  it("takes a JSON event through POST, refuses the rest, and shows the count", async () => {
    engine = new Engine({ cfg: { ...loadConfig({}), port: 0 }, client: {} as never, db: openDb(":memory:"), getLogs: async () => [] });
    engine.board.board = { at: NOW, block: "1", window: 21_600, rows: [{ id: M } as never] };
    engine.practiceLimit = new PracticeLimiter(3, 100);
    server = await startApi(0, "127.0.0.1", { routes: engine.routes(), posts: engine.posts() }, engine.stream);
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const post = async (body: string, type = "application/json", ip = "9.9.9.9") => {
      const r = await fetch(origin + "/api/practice", { method: "POST", headers: { "content-type": type, "x-forwarded-for": ip }, body });
      return { status: r.status, body: (await r.json()) as any };
    };
    expect(await post(JSON.stringify(ev()))).toEqual({ status: 200, body: { ok: true, counted: true } });
    expect((await post(JSON.stringify(ev()))).body.counted).toBe(false);
    expect((await post(JSON.stringify({ ...ev(), kind: "swap" }))).status).toBe(400);
    expect((await post("not json")).status).toBe(400);
    expect((await post(JSON.stringify(ev()), "text/plain", "8.8.8.8")).status).toBe(415);
    expect((await post(JSON.stringify({ ...ev(), pad: "x".repeat(2000) }), "application/json", "7.7.7.7")).status).toBe(413);
    expect((await post(JSON.stringify(ev()))).status).toBe(429); // the fourth event this address sent this minute (a body that is not JSON never reaches the counter)
    expect((await fetch(origin + "/api/board", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).status).toBe(405);
    const stats = (await (await fetch(origin + "/api/stats/practice")).json()) as { trades: { all: number } };
    expect(stats.trades.all).toBe(1);
  });
});
