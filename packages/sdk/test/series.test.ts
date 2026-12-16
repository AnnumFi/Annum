import { describe, expect, it } from "vitest";
import { decodeFunctionData } from "viem";
import { Annum } from "../src/client.js";
import { AnnumSeriesAbi, AnnumSeriesFactoryAbi, AnnumImpliedRateAbi } from "../src/annum-abis.js";
import { Erc20Abi } from "../src/abis.js";
import { USDG } from "../src/addresses.js";
import { civil, expectedInterest, impliedSource, interestShares, isMonthEnd, isQuarterEnd, isScheduled, monthEndAfter, monthStart, principalValue, quarterEndAfter, seriesDate, seriesKind, seriesSchedule, yieldValue } from "../src/series.js";

// the same dates the contracts' tests check (contracts/test/SeriesFactory.t.sol)
const DEC_16_2026 = 1_797_379_200;
const JAN_1_2027 = 1_798_761_600;
const FEB_1_2027 = 1_801_440_000;
const MAR_1_2027 = 1_803_859_200;
const APR_1_2027 = 1_806_537_600;
const JUL_1_2027 = 1_814_400_000;
const OCT_1_2027 = 1_822_348_800;
const FEB_29_2028 = 1_835_395_200;
const MAR_1_2028 = 1_835_481_600;

describe("the series calendar, as SeriesCalendar", () => {
  it("lists the next three month-ends and four quarter-ends", () => {
    expect(seriesSchedule(DEC_16_2026 + 13 * 3600)).toEqual([JAN_1_2027, FEB_1_2027, MAR_1_2027, APR_1_2027, JUL_1_2027, OCT_1_2027]);
    expect(monthStart(2027, 1)).toBe(JAN_1_2027);
  });

  it("knows month-ends, quarter-ends and leap years", () => {
    expect(isMonthEnd(JAN_1_2027)).toBe(true);
    expect(isQuarterEnd(JAN_1_2027)).toBe(true);
    expect(isQuarterEnd(FEB_1_2027)).toBe(false);
    expect(isMonthEnd(FEB_29_2028)).toBe(false);
    expect(monthEndAfter(FEB_29_2028, 1)).toBe(MAR_1_2028);
    expect(quarterEndAfter(monthStart(2028, 1), 1)).toBe(monthStart(2028, 4));
    expect(civil(MAR_1_2028 - 1)).toEqual({ y: 2028, m: 2, d: 29 });
    expect(isScheduled(MAR_1_2027, DEC_16_2026)).toBe(true);
    expect(isScheduled(monthStart(2027, 5), DEC_16_2026)).toBe(false);
  });

  it("names a series by the last day of its month, as the token names do", () => {
    expect(seriesDate(FEB_1_2027)).toBe("31 Jan 2027");
    expect(seriesDate(MAR_1_2028)).toBe("29 Feb 2028");
    expect(seriesKind(APR_1_2027)).toBe("quarterly");
    expect(seriesKind(MAR_1_2027)).toBe("monthly");
  });

  it("matches the contract's rule on every day for four years", () => {
    for (let t = DEC_16_2026; t < DEC_16_2026 + 4 * 365 * 86_400; t += 86_400 + 3_607) {
      const s = seriesSchedule(t);
      expect(s.length).toBeGreaterThanOrEqual(5);
      expect(s.length).toBeLessThanOrEqual(7);
      expect(s.every(isMonthEnd)).toBe(true);
      expect(s.filter(isQuarterEnd).length).toBe(4);
      expect(s[0]! - t).toBeLessThanOrEqual(31 * 86_400);
    }
  });
});

describe("the arithmetic of a split, as the contracts", () => {
  it("values Principal at the implied rate and gives Yield the rest", () => {
    const amount = 1_000_000_000_000n;
    const rate = 40_000_000_000_000_000n; // 4%
    const left = 91n * 86_400n;
    const pv = principalValue(amount, rate, left);
    // 1,000,000 / (1 + 0.04 * 91 / 365) = 990,125.9...
    expect(pv).toBe((amount * 10n ** 18n * 31_536_000n) / (10n ** 18n * 31_536_000n + rate * left));
    expect(pv / 1_000_000n).toBe(990_125n);
    expect(yieldValue(amount, rate, left)).toBe(amount - pv);
    expect(principalValue(amount, rate, 0n)).toBe(amount);
    expect(expectedInterest(amount, rate, left) / 1_000_000n).toBe(9_972n);
    expect(expectedInterest(amount, rate, 0n)).toBe(0n);
  });

  it("counts a Yield holder's interest in shares the way the series does, never more than the index grew", () => {
    const y = 1_000_000_000_000n;
    const from = 1_000_000_000_000_000_000n;
    const to = 1_010_000_000_000_000_000n;
    const shares = interestShares(y, from, to);
    // those shares are worth y * (to / from - 1) at index `to`, rounded down
    expect((shares * to) / 10n ** 24n).toBeLessThanOrEqual(10_000_000_000n);
    expect((shares * to) / 10n ** 24n).toBeGreaterThanOrEqual(9_999_999_999n);
    expect(interestShares(y, to, from)).toBe(0n);
    expect(impliedSource(3)).toBe("morpho average");
    expect(impliedSource(9)).toBe("none");
  });
});

describe("the client, for Principal and Yield", () => {
  const SERIES = "0x00000000000000000000000000000000000000c7" as const;
  const FACTORY = "0x00000000000000000000000000000000000000f1" as const;
  const IMPLIED = "0x00000000000000000000000000000000000000f2" as const;
  const WALLET = "0x00000000000000000000000000000000000000b2" as const;
  const asked: string[] = [];
  const fetchFn = (async (url: string) => {
    const path = url.replace("http://engine.test", "");
    asked.push(path);
    const body = path === "/api/contracts" ? { contracts: { seriesFactory: FACTORY, impliedRate: IMPLIED } } : path.startsWith("/api/quote/split") ? { available: true, minted: "999" } : path === "/api/series" ? { deployed: true, series: [] } : null;
    return new Response(JSON.stringify(body ?? { error: "not found" }), { status: body ? 200 : 404 });
  }) as typeof fetch;
  let allowance = 0n;
  const chain = {
    readContract: async ({ functionName }: { functionName: string }) => {
      if (functionName === "allowance") return allowance;
      if (functionName === "rateOf") return [38_400_000_000_000_000n, 3, true];
      return 0n;
    },
  };
  const a = new Annum({ engineUrl: "http://engine.test/api", fetch: fetchFn, client: chain as never });

  it("prepares a split: an approval of USDG for the series when short, then split to the wallet", async () => {
    const txs = await a.prepareSplit({ series: SERIES, amount: 5_000_000_000n, wallet: WALLET });
    expect(txs.map((t) => t.to)).toEqual([USDG, SERIES]);
    const approve = decodeFunctionData({ abi: Erc20Abi, data: txs[0]!.data });
    expect(String(approve.args?.[0]).toLowerCase()).toBe(SERIES);
    const split = decodeFunctionData({ abi: AnnumSeriesAbi, data: txs[1]!.data });
    expect(split.functionName).toBe("split");
    expect(split.args?.map((x) => (typeof x === "string" ? x.toLowerCase() : x))).toEqual([5_000_000_000n, WALLET]);
    allowance = 10n ** 30n;
    expect((await a.prepareSplit({ series: SERIES, amount: 1n, wallet: WALLET })).length).toBe(1);
    await expect(a.prepareSplit({ series: SERIES, amount: 0n, wallet: WALLET })).rejects.toThrow(RangeError);
  });

  it("prepares recombine, redeem, claim and creating a series", async () => {
    const low = (xs: readonly unknown[] | undefined) => (xs ?? []).map((x) => (typeof x === "string" ? x.toLowerCase() : x));
    const r = decodeFunctionData({ abi: AnnumSeriesAbi, data: (await a.prepareRecombine({ series: SERIES, amount: 7n, to: WALLET }))[0]!.data });
    expect([r.functionName, low(r.args)]).toEqual(["recombine", [7n, WALLET]]);
    const d = decodeFunctionData({ abi: AnnumSeriesAbi, data: (await a.prepareRedeem({ series: SERIES, amount: 9n, to: WALLET }))[0]!.data });
    expect([d.functionName, low(d.args)]).toEqual(["redeem", [9n, WALLET]]);
    const c = decodeFunctionData({ abi: AnnumSeriesAbi, data: (await a.prepareClaimInterest({ series: SERIES, to: WALLET }))[0]!.data });
    expect([c.functionName, low(c.args)]).toEqual(["claim", [WALLET]]);
    const create = (await a.prepareCreateSeries({ market: ("0x" + "ab".repeat(32)) as `0x${string}`, maturity: FEB_1_2027 }))[0]!;
    expect(create.to).toBe(FACTORY);
    expect(decodeFunctionData({ abi: AnnumSeriesFactoryAbi, data: create.data }).args).toEqual(["0x" + "ab".repeat(32), BigInt(FEB_1_2027)]);
    await expect(a.prepareRecombine({ series: SERIES, amount: 0n, to: WALLET })).rejects.toThrow(RangeError);
  });

  it("reads the implied rate from the chain and quotes a split through the engine", async () => {
    expect(await a.readImpliedRate(SERIES)).toEqual({ rate: 38_400_000_000_000_000n, source: "morpho average", ready: true });
    expect((await a.quoteSplit({ series: SERIES, amount: 1000n })).minted).toBe("999");
    expect(asked).toContain(`/api/quote/split?series=${SERIES}&amount=1000`);
    expect((await a.series()).deployed).toBe(true);
    expect(AnnumImpliedRateAbi.some((x) => x.type === "function" && x.name === "valueOf")).toBe(true);
  });
});
