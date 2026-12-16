import { describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { decodeFunctionData } from "viem";
import { Annum, AnnumSeriesAbi, USDG } from "annum-sdk";
import { createServer } from "../src/server.js";

const M = "0x" + "c8".repeat(32);
const S1 = "0x00000000000000000000000000000000000000d1";
const WALLET = "0x00000000000000000000000000000000000000b2";
const FEB_1_2027 = 1_801_440_000;
const view = { address: S1, market: M, collateralSymbol: "USDe", maturity: FEB_1_2027, date: "31 Jan 2027", kind: "monthly", principal: "0x00000000000000000000000000000000000000d2", feed: "0x00000000000000000000000000000000000000d3", name: "Annum Yield, USDe market, 31 Jan 2027", symbol: "YT-USDe-31JAN2027", matured: false, paused: false, principalSupply: "250000000000", yieldSupply: "250000000000", totalAssets: "251000000000", index: "1004000000000000000", maturityIndex: "0", implied: { rate: "38400000000000000", source: "morpho average", ready: true }, principalPrice: "996512" };
let quote: Record<string, unknown> = { available: true, series: S1, amount: "10000000000", minted: "9999999999", maturity: FEB_1_2027, secondsLeft: 3_000_000, impliedRate: "38400000000000000", impliedSource: "morpho average", principalValue: "9965119999", yieldValue: "34880000", expectedInterest: "34879999" };
const asked: string[] = [];
const fetchFn = (async (url: string) => {
  const u = new URL(url);
  asked.push(u.pathname + u.search);
  const body =
    u.pathname === "/api/series" ? { deployed: true, at: 1, factory: "0x00000000000000000000000000000000000000f1", implied: null, schedule: [FEB_1_2027], series: [view] }
    : u.pathname === `/api/series/${S1}` ? { ...view, history: [{ ts: 1, rate: "38000000000000000", source: "morpho average" }] }
    : u.pathname === "/api/quote/split" ? quote
    : u.pathname === `/api/wallet/${WALLET}/series` ? { wallet: WALLET, holdings: [{ series: S1, market: M, maturity: FEB_1_2027, date: "31 Jan 2027", matured: false, principal: "1000000000", yield: "1000000000", claimable: "1234567", principalAssets: "999999999" }] }
    : null;
  return new Response(JSON.stringify(body ?? { error: "not found" }), { status: body ? 200 : 404 });
}) as typeof fetch;
const chain = { readContract: async () => 0n };

async function connect() {
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createServer({ annum: new Annum({ engineUrl: "http://engine.test/api", fetch: fetchFn, client: chain as never }) }).connect(b);
  const client = new Client({ name: "test", version: "1" });
  await client.connect(a);
  return client;
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = (r: any) => JSON.parse((r.content as { text: string }[])[0]!.text);

describe("Principal and Yield tools", () => {
  it("lists series with the implied rate and where it comes from", async () => {
    const r = json(await (await connect()).callTool({ name: "list_series", arguments: {} }));
    expect(r.series[0]).toMatchObject({ series: S1, ends: "31 Jan 2027", impliedRate: "3.84%", impliedSource: "morpho average", principalWorthPerUsdg: "0.996512", deposit: "251000 USDG" });
    expect(r.schedule[0]).toEqual({ maturity: FEB_1_2027, ends: "31 Jan 2027", kind: "monthly" });
    const other = json(await (await connect()).callTool({ name: "list_series", arguments: { market: "0x" + "11".repeat(32) } }));
    expect(other.series).toEqual([]);
  });

  it("answers one series' implied rate and its history", async () => {
    const r = json(await (await connect()).callTool({ name: "implied_rate", arguments: { series: S1 } }));
    expect(r.impliedRate).toBe("3.84%");
    expect(r.history[0].rate).toBe("3.8%");
  });

  it("quotes a split with readable figures", async () => {
    const r = json(await (await connect()).callTool({ name: "quote_split", arguments: { series: S1, amount: "10000" } }));
    expect(r.mintedText).toBe("9999.99 USDG");
    expect(r.impliedRateText).toBe("3.84%");
    expect(r.expectedInterestText).toBe("34.87 USDG");
    expect(asked).toContain(`/api/quote/split?series=${S1}&amount=10000000000`);
  });

  it("prepares a split (approval, then split) and refuses when the quote is not available", async () => {
    const r = json(await (await connect()).callTool({ name: "prepare_split", arguments: { series: S1, wallet: WALLET, amount: "10000" } }));
    expect(r.transactions.map((t: { to: string }) => t.to.toLowerCase())).toEqual([USDG, S1]);
    const d = decodeFunctionData({ abi: AnnumSeriesAbi, data: r.transactions[1].data });
    expect(d.functionName).toBe("split");
    expect(d.args?.[0]).toBe(10_000_000_000n);
    quote = { available: false, reason: "New splits are paused on this market", series: S1, amount: "1", maturity: FEB_1_2027, secondsLeft: 1 };
    const refused = await (await connect()).callTool({ name: "prepare_split", arguments: { series: S1, wallet: WALLET, amount: "1" } });
    expect(refused.isError).toBe(true);
    expect((refused.content as { text: string }[])[0]!.text).toMatch(/paused/);
  });

  it("prepares recombine, redeem and claim, and reads a wallet's holdings", async () => {
    const c = await connect();
    for (const [name, fn] of [["prepare_recombine", "recombine"], ["prepare_redeem", "redeem"]] as const) {
      const r = json(await c.callTool({ name, arguments: { series: S1, to: WALLET, amount: "5" } }));
      const d = decodeFunctionData({ abi: AnnumSeriesAbi, data: r.transactions[0].data });
      expect(d.functionName).toBe(fn);
      expect(d.args?.[0]).toBe(5_000_000n);
    }
    const cl = json(await c.callTool({ name: "prepare_claim_interest", arguments: { series: S1, to: WALLET } }));
    expect(decodeFunctionData({ abi: AnnumSeriesAbi, data: cl.transactions[0].data }).functionName).toBe("claim");
    const h = json(await c.callTool({ name: "series_positions", arguments: { wallet: WALLET } }));
    expect(h.holdings[0]).toMatchObject({ ends: "31 Jan 2027", principal: "1000", claimableInterest: "1.234567 USDG", principalRedeemsFor: "999.99 USDG" });
  });
});
