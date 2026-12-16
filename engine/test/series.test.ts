import { describe, expect, it } from "vitest";
import type { PublicClient } from "viem";
import { seriesKeeper } from "../src/keepers/series.js";
import type { Signer } from "../src/keepers/wallet.js";
import { makeLocalSigner } from "../src/keepers/wallet.js";
import { openDb } from "../src/db.js";
import { loadConfig } from "../src/config.js";
import { Engine } from "../src/engine.js";

const FACTORY = "0x00000000000000000000000000000000000000f1" as const;
const IMPLIED = "0x00000000000000000000000000000000000000f2" as const;
const M1 = ("0x" + "a1".repeat(32)) as `0x${string}`;
const M2 = ("0x" + "a2".repeat(32)) as `0x${string}`;
const S1 = "0x00000000000000000000000000000000000000c1" as const;
const S2 = "0x00000000000000000000000000000000000000c2" as const;
const WALLET = "0x00000000000000000000000000000000000000b2";
const NOW = 1_800_000_000;
const FEB_1_2027 = 1_801_440_000;
const JAN_1_2027 = 1_798_761_600;

/** A chain with a factory, two series (one matured with no maturity index yet) and an implied rate. */
function chain(o: { due?: Record<string, bigint[]> } = {}) {
  const due = { [M1]: [FEB_1_2027], [M2]: [], ...(o.due ?? {}) } as Record<string, bigint[] | number[]>;
  const created: string[] = [];
  const series: Record<string, { market: string; maturity: number; principal: string; feed: string; matured: boolean; maturityIndex: bigint }> = {
    [S1]: { market: M1, maturity: FEB_1_2027, principal: "0x00000000000000000000000000000000000000d1", feed: "0x00000000000000000000000000000000000000e1", matured: false, maturityIndex: 0n },
    [S2]: { market: M2, maturity: JAN_1_2027, principal: "0x00000000000000000000000000000000000000d2", feed: "0x00000000000000000000000000000000000000e2", matured: true, maturityIndex: 0n },
  };
  const read = (address: string, functionName: string, args: unknown[] = []): unknown => {
    const a = address.toLowerCase();
    if (a === FACTORY) {
      if (functionName === "marketCount") return 2n;
      if (functionName === "markets") return [M1, M2][Number(args[0])];
      if (functionName === "nextDue") {
        const q = due[args[0] as string] ?? [];
        return q.length ? BigInt(q[0]!) : 0n;
      }
      if (functionName === "seriesList") return [S1, S2];
      if (functionName === "feedOf") return series[(args[0] as string).toLowerCase()]!.feed;
      if (functionName === "schedule") return [BigInt(FEB_1_2027)];
      if (functionName === "isPaused") return false;
    }
    if (a === IMPLIED && functionName === "rateOf") return a === IMPLIED && (args[0] as string).toLowerCase() === S1 ? [38_400_000_000_000_000n, 3, true] : [0n, 0, false];
    const s = series[a];
    if (s) {
      if (functionName === "market") return s.market;
      if (functionName === "maturity") return BigInt(s.maturity);
      if (functionName === "maturityIndex") return s.maturityIndex;
      if (functionName === "principal") return s.principal;
      if (functionName === "name") return "Annum Yield";
      if (functionName === "symbol") return "YT";
      if (functionName === "summary") return { matured: s.matured, paused: false, principalSupply: 250_000_000_000n, yieldSupply: 250_000_000_000n, totalAssets: 251_000_000_000n, index: 10n ** 18n, maturityIndex: s.maturityIndex };
      if (functionName === "holding") return a === S1 ? { principal: 1_000_000_000n, yield: 1_000_000_000n, claimableShares: 1n, claimableAssets: 1_234_567n, principalAssets: 999_999_999n } : { principal: 0n, yield: 0n, claimableShares: 0n, claimableAssets: 0n, principalAssets: 0n };
      if (functionName === "previewSplit") return (args[0] as bigint) - 1n;
    }
    throw new Error(`no ${functionName} at ${address}`);
  };
  const pub = {
    readContract: async ({ address, functionName, args }: { address: string; functionName: string; args?: unknown[] }) => read(address, functionName, args),
    multicall: async ({ contracts, allowFailure }: { contracts: { address: string; functionName: string; args?: unknown[] }[]; allowFailure?: boolean }) =>
      contracts.map((c) => {
        try {
          const v = read(c.address, c.functionName, c.args);
          return allowFailure === false ? v : { status: "success", result: v };
        } catch (e) {
          if (allowFailure === false) throw e;
          return { status: "failure", error: e };
        }
      }),
    getBlock: async () => ({ timestamp: BigInt(NOW) }),
  } as unknown as PublicClient;
  const sent: string[] = [];
  const signer: Signer = {
    address: "0x0000000000000000000000000000000000000001",
    send: async (address, _abi, fn, args) => {
      sent.push(`${fn}${args?.length ? `(${String(args[0]).slice(0, 6)})` : ""}@${address.slice(-2)}`);
      if (fn === "create") {
        const q = due[args![0] as string]!;
        created.push(String(q.shift()));
      }
      if (fn === "checkpoint") series[address.toLowerCase()]!.maturityIndex = 1n;
      return { hash: "0xabc", ok: true, gasWei: 1n };
    },
  };
  return { pub, signer, sent, created };
}

const C: ReturnType<typeof loadConfig>["contracts"] = { ...loadConfig({}).contracts, seriesFactory: FACTORY, impliedRate: IMPLIED };

describe("the series keeper", () => {
  it("creates every series that is due, then fixes the maturity of a series that has matured", async () => {
    const c = chain({ due: { [M1]: [BigInt(FEB_1_2027), BigInt(FEB_1_2027 + 2_419_200)] } });
    const r = await seriesKeeper(c.pub, c.signer, C).run();
    expect(c.sent).toEqual([`create(${M1.slice(0, 6)})@f1`, `create(${M1.slice(0, 6)})@f1`, "checkpoint@c2"]);
    expect(r?.detail).toMatch(/created .* created .* matured/);
    // the next run finds nothing to do
    c.sent.length = 0;
    expect((await seriesKeeper(c.pub, c.signer, C).run())?.detail).toBe("nothing due");
    expect(c.sent).toEqual([]);
  });

  it("is off without a key or a factory", () => {
    const c = chain();
    expect(seriesKeeper(c.pub, null, C).on).toBe(false);
    expect(seriesKeeper(c.pub, c.signer, { ...C, seriesFactory: null }).on).toBe(false);
    expect(seriesKeeper(c.pub, c.signer, C).on).toBe(true);
  });

  it("takes an unlocked account only on a local node, and the config only with a local node", () => {
    const pub = chain().pub;
    expect(() => makeLocalSigner(WALLET as `0x${string}`, pub, "https://rpc.mainnet.chain.robinhood.com")).toThrow(/local/);
    expect(makeLocalSigner(WALLET as `0x${string}`, pub, "http://127.0.0.1:8545").address).toBe(WALLET);
    expect(loadConfig({ ANNUM_KEEPER_ACCOUNT: WALLET, ANNUM_RPC_URL: "https://rpc.mainnet.chain.robinhood.com", ANNUM_RPC_ONLY: "1" }).keeperAccount).toBe(null);
    expect(loadConfig({ ANNUM_KEEPER_ACCOUNT: WALLET, ANNUM_RPC_URL: "http://127.0.0.1:8545" }).keeperAccount).toBe(null);
    expect(loadConfig({ ANNUM_KEEPER_ACCOUNT: WALLET, ANNUM_RPC_URL: "http://127.0.0.1:8545", ANNUM_RPC_ONLY: "1" }).keeperAccount).toBe(WALLET);
    expect(loadConfig({ ANNUM_SERIES_FACTORY: FACTORY, ANNUM_IMPLIED_RATE: IMPLIED }).contracts.seriesFactory).toBe(FACTORY);
  });
});

describe("the series routes", () => {
  function engine(contracts = C) {
    const c = chain();
    const e = new Engine({ cfg: { ...loadConfig({}), contracts }, client: c.pub, db: openDb(":memory:"), getLogs: async () => [] });
    const get = async (path: string) => {
      const u = new URL(path, "http://engine");
      for (const [re, h] of e.routes()) {
        const m = u.pathname.match(re);
        if (m) return (await h({} as never, u, m)) as Record<string, unknown> | undefined;
      }
      return undefined;
    };
    return { e, get };
  }

  it("lists every series with its supply, its implied rate and its source, and records the rate an hour at a time", async () => {
    const { e, get } = engine();
    const l = (await get("/api/series")) as { deployed: boolean; schedule: number[]; series: { address: string; implied: { rate: string | null; source: string; ready: boolean }; principalPrice: string | null; date: string; kind: string; matured: boolean }[] };
    expect(l.deployed).toBe(true);
    expect(l.schedule).toEqual([FEB_1_2027]);
    expect(l.series.map((s) => s.address)).toEqual([S2, S1]);
    const s1 = l.series.find((s) => s.address === S1)!;
    expect(s1.implied).toEqual({ rate: "38400000000000000", source: "morpho average", ready: true });
    expect(s1.date).toBe("31 Jan 2027");
    expect(s1.kind).toBe("monthly");
    expect(BigInt(s1.principalPrice!)).toBeLessThan(1_000_000n);
    const s2 = l.series.find((s) => s.address === S2)!;
    expect(s2.matured).toBe(true);
    expect(s2.principalPrice).toBe("1000000");
    expect(s2.implied.ready).toBe(false);
    const one = (await get(`/api/series/${S1}`)) as { history: { rate: string }[] };
    expect(one.history).toHaveLength(1);
    expect(one.history[0]!.rate).toBe("38400000000000000");
    expect(await get(`/api/series/0x${"99".repeat(20)}`)).toBeUndefined();
    e.db.close();
  });

  it("answers a wallet's holdings and quotes a split, and says why when nothing is deployed", async () => {
    const { e, get } = engine();
    const h = (await get(`/api/wallet/${WALLET}/series`)) as { holdings: { series: string; claimable: string }[] };
    expect(h.holdings).toEqual([expect.objectContaining({ series: S1, claimable: "1234567", principal: "1000000000" })]);
    const q = (await get(`/api/quote/split?series=${S1}&amount=10000000000`)) as Record<string, string | boolean | number>;
    expect(q.available).toBe(true);
    expect(q.minted).toBe("9999999999");
    expect(q.impliedSource).toBe("morpho average");
    expect(BigInt(q.principalValue as string) + BigInt(q.yieldValue as string)).toBe(9_999_999_999n);
    expect(Number(q.secondsLeft)).toBe(FEB_1_2027 - NOW);
    const matured = (await get(`/api/quote/split?series=${S2}&amount=5`)) as Record<string, unknown>;
    expect(matured.available).toBe(false);
    expect(String(matured.reason)).toMatch(/matured/);
    await expect(get(`/api/quote/split?series=0x12&amount=5`)).rejects.toThrow(/series is a series address/);
    await expect(get(`/api/quote/split?series=${S1}`)).rejects.toThrow(/amount/);
    e.db.close();
    const bare = engine({ ...C, seriesFactory: null, impliedRate: null });
    expect(await bare.get("/api/series")).toMatchObject({ deployed: false, series: [] });
    expect(await bare.get(`/api/quote/split?series=${S1}&amount=5`)).toMatchObject({ available: false, reason: "Principal and Yield are not deployed yet" });
    expect(await bare.get(`/api/wallet/${WALLET}/series`)).toEqual({ wallet: WALLET, holdings: [] });
    bare.e.db.close();
  });
});
