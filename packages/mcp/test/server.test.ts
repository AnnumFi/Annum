import { describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { decodeFunctionData } from "viem";
import { Annum, AnnumSwapsAbi } from "annum-sdk";
import { createServer } from "../src/server.js";

const M = "0x" + "c8".repeat(32);
const SWAPS = "0x00000000000000000000000000000000000000a1";
const WALLET = "0x00000000000000000000000000000000000000b2";
const BOARD = { at: 1, block: "2", window: 21600, rows: [{ id: M, collateral: { token: "0x1", symbol: "USDe", decimals: 18 }, borrowApr: "42000000000000000", supplyApr: "37000000000000000", avgBorrowApr: "41000000000000000", avgSupplyApr: "36000000000000000", avgReady: true, utilization: "900000000000000000", supplied: "265000000000000", borrowed: "238000000000000", realized: { day: "41900000000000000", week: null, month: null } }] };
const LOCK = { market: M, term: 2592000, notional: "250000000000", todayApr: "42000000000000000", avgApr: "41000000000000000", available: true, lockedRate: "42500000000000000", fee: "41095891", lockedCost: "914383563", initialMargin: "2554794521", costAtToday: "863013698" };

const asked: string[] = [];
const fetchFn = (async (url: string) => {
  const u = new URL(url);
  asked.push(u.pathname + u.search);
  const body = u.pathname === "/api/board" ? BOARD : u.pathname === "/api/quote/lock" ? LOCK : u.pathname === "/api/contracts" ? { contracts: { swaps: SWAPS } } : u.pathname === "/api/quote/cap" ? { available: false, reason: "Annum's contracts are not deployed yet" } : null;
  return new Response(JSON.stringify(body ?? { error: "not found" }), { status: body ? 200 : 404 });
}) as typeof fetch;
const chain = { readContract: async () => 0n };

async function connect() {
  const [a, b] = InMemoryTransport.createLinkedPair();
  const annum = new Annum({ engineUrl: "http://engine.test/api", fetch: fetchFn, client: chain as never });
  await createServer({ annum }).connect(b);
  const client = new Client({ name: "test", version: "1" });
  await client.connect(a);
  return client;
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = (r: any) => JSON.parse((r.content as { text: string }[])[0]!.text);

describe("annum MCP server", () => {
  it("lists its tools", async () => {
    const c = await connect();
    const names = (await c.listTools()).tools.map((t) => t.name).sort();
    expect(names).toEqual(["burns", "engine_status", "lookback", "market_history", "position", "positions", "prepare_cap", "prepare_close", "prepare_earn", "prepare_lock", "prepare_settings", "quote_cap", "quote_earn", "quote_lock", "rate_board", "rate_curve", "vaults", "wallet_loans"]);
  });

  it("reads the rate board as readable figures", async () => {
    const c = await connect();
    const r = json(await c.callTool({ name: "rate_board", arguments: {} }));
    expect(r.markets[0].borrowNow).toBe("4.2%");
    expect(r.markets[0].borrowAverage).toBe("4.1%");
    expect(r.markets[0].supplied).toBe("265000000 USDG");
  });

  it("quotes a lock with text next to raw units", async () => {
    const c = await connect();
    const r = json(await c.callTool({ name: "quote_lock", arguments: { market: M, notional: "250000" } }));
    expect(r.lockedRateText).toBe("4.25%");
    expect(r.feeText).toBe("41.09 USDG");
    expect(asked.some((p) => p.includes("notional=250000000000"))).toBe(true);
  });

  it("prepares a lock with a rate limit a little above the quote, and sends nothing", async () => {
    const c = await connect();
    const r = json(await c.callTool({ name: "prepare_lock", arguments: { market: M, wallet: WALLET, notional: "250000", margin: "3000" } }));
    expect(r.transactions).toHaveLength(2);
    const d = decodeFunctionData({ abi: AnnumSwapsAbi, data: r.transactions[1].data });
    const p = (d.args as unknown as [{ limitRate: bigint; linkLoan: boolean; margin: bigint }])[0];
    expect(p.linkLoan).toBe(true);
    expect(p.margin).toBe(3_000_000_000n);
    expect(p.limitRate).toBeGreaterThan(42_500_000_000_000_000n);
    expect(p.limitRate).toBeLessThan(44_500_000_000_000_000n);
  });

  it("says why when there is no price", async () => {
    const c = await connect();
    const r = await c.callTool({ name: "prepare_cap", arguments: { market: M, wallet: WALLET, notional: "1000", strike: "6" } });
    expect(r.isError).toBe(true);
    expect((r.content as { text: string }[])[0]!.text).toMatch(/not deployed/);
  });

  it("quotes and prepares for 180 days, and refuses a term Annum does not run", async () => {
    const c = await connect();
    await c.callTool({ name: "quote_lock", arguments: { market: M, notional: "250000", term: 180 } });
    expect(asked).toContain(`/api/quote/lock?market=${M}&term=180&notional=250000000000`);
    const r = json(await c.callTool({ name: "prepare_lock", arguments: { market: M, wallet: WALLET, notional: "250000", margin: "15000", term: 180 } }));
    const d = decodeFunctionData({ abi: AnnumSwapsAbi, data: r.transactions[1].data });
    const p = (d.args as unknown as [{ pool: string }])[0];
    expect(p.pool).toBe(new Annum({ engineUrl: "http://x/api" }).poolId(M as `0x${string}`, "borrow", 180));
    const bad = await c.callTool({ name: "quote_lock", arguments: { market: M, notional: "250000", term: 365 } });
    expect(bad.isError).toBe(true);
  });

  it("refuses malformed amounts", async () => {
    const c = await connect();
    const r = await c.callTool({ name: "quote_lock", arguments: { market: M, notional: "1e6" } });
    expect(r.isError).toBe(true);
  });
});
