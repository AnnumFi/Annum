// The engine's way to Robinhood Chain. Requests are spaced (the public node turns away bursts), retried with backoff on
// 429/403 and dropped sockets, and tried against each configured node in turn: ANNUM_RPC_URL first, then
// ANNUM_RPC_FALLBACK_URLS (comma separated), then the public node. Node URLs never reach a log line.
import { createPublicClient, fallback, http, type Log, type PublicClient, type Transport } from "viem";
import { PUBLIC_RPC, robinhoodChain } from "annum-sdk";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function rpcUrls(env = process.env): string[] {
  // a rehearsal points at its local fork only: nothing may fall back to the real chain
  if (env.ANNUM_RPC_ONLY === "1" && env.ANNUM_RPC_URL) return [env.ANNUM_RPC_URL];
  const list = [env.ANNUM_RPC_URL, ...(env.ANNUM_RPC_FALLBACK_URLS || "").split(","), PUBLIC_RPC].map((s) => (s || "").trim()).filter(Boolean);
  return [...new Set(list)];
}

/** Strips node URLs (they can carry keys) out of an error message. */
export function describeRpcError(e: unknown): string {
  const x = e as { shortMessage?: string; details?: string; message?: string; cause?: { message?: string } };
  const msg = [x?.shortMessage, x?.details, x?.cause?.message].filter(Boolean).join(": ") || String(x?.message || e);
  return msg.replace(/https?:\/\/[^\s"')]+/g, "<node>").slice(0, 240);
}

let last = 0;
const SPACING_MS = Number(process.env.ANNUM_RPC_SPACING_MS || 120);

/** A fetch that waits its turn and backs off when the node says slow down. */
export const pacedFetch: typeof fetch = async (input, init) => {
  let wait = 500;
  for (let attempt = 0; ; attempt++) {
    const now = Date.now();
    const at = Math.max(now, last + SPACING_MS);
    last = at;
    if (at > now) await sleep(at - now);
    try {
      const r = await fetch(input, init);
      if ((r.status === 429 || r.status === 403 || r.status >= 500) && attempt < 5) {
        await sleep(r.status === 429 ? wait * 2 : wait);
        wait = Math.min(wait * 2, 15_000);
        continue;
      }
      return r;
    } catch (e) {
      if (attempt >= 4) throw e;
      await sleep(wait);
      wait = Math.min(wait * 2, 15_000);
    }
  }
};

export function makeClient(urls = rpcUrls()): PublicClient {
  const transports: Transport[] = urls.map((u) => http(u, { fetchFn: pacedFetch, timeout: 20_000, retryCount: 1, batch: false }));
  return createPublicClient({ chain: robinhoodChain, transport: transports.length > 1 ? fallback(transports) : transports[0]!, batch: { multicall: { wait: 16 } } }) as PublicClient;
}

/** A node refusal that a smaller range answers: over 10,000 results, over its block span, or over its time budget. */
export const isRangeRefusal = (e: unknown) => /exceeds limit|timed out|too many|spans|narrow the block range|range|limit/i.test(describeRpcError(e));

/** eth_getLogs over a range, split in halves whenever the node refuses the range. */
export async function getLogsSplit<T>(fetchRange: (from: bigint, to: bigint) => Promise<T[]>, from: bigint, to: bigint, depth = 0): Promise<T[]> {
  try {
    return await fetchRange(from, to);
  } catch (e) {
    if (depth < 24 && to > from && isRangeRefusal(e)) {
      const mid = from + (to - from) / 2n;
      const a = await getLogsSplit(fetchRange, from, mid, depth + 1);
      const b = await getLogsSplit(fetchRange, mid + 1n, to, depth + 1);
      return a.concat(b);
    }
    throw e;
  }
}

export interface RawLogArgs {
  address?: `0x${string}` | `0x${string}`[];
  fromBlock: bigint;
  toBlock: bigint;
  topics?: unknown;
}

/** eth_getLogs with raw topics. Logs come back in viem's shape: block numbers bigint, log indexes numbers. */
export async function rawGetLogs(client: Pick<PublicClient, "request">, args: RawLogArgs): Promise<Log[]> {
  const res = (await client.request({
    method: "eth_getLogs",
    params: [{ address: args.address, topics: args.topics as never, fromBlock: `0x${args.fromBlock.toString(16)}`, toBlock: `0x${args.toBlock.toString(16)}` }],
  } as never)) as (Omit<Log, "blockNumber" | "logIndex"> & { blockNumber: string; logIndex: string })[];
  return res.map((l) => ({ ...l, blockNumber: BigInt(l.blockNumber), logIndex: Number(l.logIndex) }) as unknown as Log);
}

export type GetLogs = (args: RawLogArgs) => Promise<Log[]>;
