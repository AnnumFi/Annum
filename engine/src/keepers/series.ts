// The series keeper (phase one, Principal and Yield), checked every minute with the keeper wallet:
//   1. creates every series that is due: for each market the factory lists, the factory's nextDue says the earliest
//      scheduled date with no series yet (the rule decides the dates; anyone could create it, the keeper just does it
//      first), and the keeper creates it, then asks again;
//   2. fixes the maturity index of every series that has matured and has none yet (`checkpoint`), so Yield stops and
//      Principal redeems at face value from the first minute.
// It sends through the shared signer (wallet.ts), so it takes its turn with every other keeper on the same wallet.
import type { PublicClient } from "viem";
import { AnnumSeriesAbi, AnnumSeriesFactoryAbi } from "annum-sdk";
import type { Keeper } from "../engine.js";
import type { Contracts } from "../config.js";
import type { Signer } from "./wallet.js";

type Pub = Pick<PublicClient, "multicall" | "readContract" | "getBlock">;
const short = (e: unknown) => String((e as { shortMessage?: string }).shortMessage ?? (e as Error).message ?? e).slice(0, 100);
/** At most this many series a run (the schedule holds seven a market at most). */
const MAX_CREATES = 12;

export function seriesKeeper(pub: Pub, signer: Signer | null, c: Contracts, everyMs = 60_000): Keeper {
  return {
    name: "series",
    everyMs,
    on: !!signer && !!c.seriesFactory,
    async run() {
      const f = c.seriesFactory!;
      const out: string[] = [];
      let tx: string | undefined;
      const n = Number(await pub.readContract({ address: f, abi: AnnumSeriesFactoryAbi, functionName: "marketCount" }));
      const markets = n ? ((await pub.multicall({ contracts: Array.from({ length: n }, (_, i) => ({ address: f, abi: AnnumSeriesFactoryAbi, functionName: "markets", args: [BigInt(i)] })) as never, allowFailure: false })) as `0x${string}`[]) : [];
      let created = 0;
      for (const m of markets) {
        while (created < MAX_CREATES) {
          const due = (await pub.readContract({ address: f, abi: AnnumSeriesFactoryAbi, functionName: "nextDue", args: [m] })) as bigint;
          if (due === 0n) break;
          try {
            const r = await signer!.send(f, AnnumSeriesFactoryAbi as never, "create", [m, due]);
            tx = r!.hash;
            created++;
            out.push(`created ${m.slice(0, 10)} ${new Date(Number(due) * 1000).toISOString().slice(0, 10)}`);
          } catch (e) {
            out.push(`create ${m.slice(0, 10)} waits: ${short(e)}`);
            break;
          }
        }
      }
      const list = (await pub.readContract({ address: f, abi: AnnumSeriesFactoryAbi, functionName: "seriesList" })) as `0x${string}`[];
      if (list.length) {
        const t = Number((await pub.getBlock({ blockTag: "latest" })).timestamp);
        const r = (await pub.multicall({ contracts: list.flatMap((s) => [{ address: s, abi: AnnumSeriesAbi, functionName: "maturity" }, { address: s, abi: AnnumSeriesAbi, functionName: "maturityIndex" }]) as never, allowFailure: true })) as { result?: bigint }[];
        for (let i = 0; i < list.length; i++) {
          const mat = r[2 * i]?.result;
          const idx = r[2 * i + 1]?.result;
          if (mat === undefined || idx === undefined || idx !== 0n || Number(mat) > t) continue;
          try {
            const x = await signer!.send(list[i]!, AnnumSeriesAbi as never, "checkpoint");
            tx = x!.hash;
            out.push(`matured ${list[i]!.slice(0, 10)}`);
          } catch (e) {
            out.push(`maturity of ${list[i]!.slice(0, 10)} waits: ${short(e)}`);
          }
        }
      }
      return { detail: out.join("; ") || "nothing due", tx };
    },
  };
}
