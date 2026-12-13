// A small model of Morpho's logs and reads for engine tests: markets are created, events appended, and getLogs answers
// like the real node, refusing spans over 10M blocks and results over a cap.
import { encodeAbiParameters, encodeEventTopics, type Log } from "viem";
import { MorphoAbi, MORPHO, USDG, marketId, type MarketParams } from "annum-sdk";
import type { RawLogArgs } from "../src/chain/client.js";

export const OTHER = "0x00000000000000000000000000000000000000aa" as const;
export const IRM = MORPHO.adaptiveCurveIrm as `0x${string}`;
let txn = 0;
const hash = () => `0x${(++txn).toString(16).padStart(64, "0")}` as `0x${string}`;

export function params(collateral: string, lltv = 915000000000000000n, loan: string = USDG): MarketParams {
  return { loanToken: loan as `0x${string}`, collateralToken: collateral as `0x${string}`, oracle: "0x00000000000000000000000000000000000000c1", irm: IRM, lltv };
}

export class FakeMorpho {
  logs: Log[] = [];
  head = 1000n;
  maxResults = 10_000;
  calls = 0;
  ts = new Map<bigint, bigint>();

  push(block: bigint, name: string, args: Record<string, unknown>) {
    const ev = MorphoAbi.find((x) => x.type === "event" && x.name === name)! as never as { inputs: { name: string; type: string; indexed?: boolean; components?: unknown }[] };
    const topics = encodeEventTopics({ abi: MorphoAbi, eventName: name as never, args: args as never });
    const data = encodeAbiParameters(ev.inputs.filter((i) => !i.indexed) as never, ev.inputs.filter((i) => !i.indexed).map((i) => args[i.name]) as never);
    this.logs.push({ address: MORPHO.blue, topics, data, blockNumber: block, logIndex: this.logs.length, transactionHash: hash(), blockHash: null, transactionIndex: 0, removed: false } as unknown as Log);
    if (block > this.head) this.head = block;
  }

  createMarket(block: bigint, p: MarketParams) {
    this.push(block, "CreateMarket", { id: marketId(p), marketParams: p });
    return marketId(p);
  }

  getLogs = async (a: RawLogArgs): Promise<Log[]> => {
    this.calls++;
    if (a.toBlock - a.fromBlock + 1n > 10_000_000n) throw new Error(`query spans ${a.toBlock - a.fromBlock + 1n} blocks, narrow the block range`);
    const t0 = (a.topics as (string | string[] | null)[] | undefined)?.[0];
    const t1 = (a.topics as (string | string[] | null)[] | undefined)?.[1];
    const match = (want: string | string[] | null | undefined, got: string | undefined) => !want || (Array.isArray(want) ? want.map((x) => x.toLowerCase()).includes(got!.toLowerCase()) : want.toLowerCase() === got?.toLowerCase());
    const out = this.logs.filter((l) => l.blockNumber! >= a.fromBlock && l.blockNumber! <= a.toBlock && match(t0, l.topics[0]) && match(t1, l.topics[1]));
    if (out.length > this.maxResults) throw new Error("logs matched by query exceeds limit of 10000");
    return out;
  };
}
