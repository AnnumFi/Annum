// Engine settings, all from the environment. Contract addresses come either one by one (ANNUM_ENGINE, ...) or from an
// address file written by the deploy scripts (ANNUM_ADDRESSES_FILE=contracts/broadcast/mainnet.env).
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { rpcUrls } from "./chain/client.js";

export const ENGINE_DIR = join(dirname(fileURLToPath(import.meta.url)), "..");

export function parseEnvFile(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m) out[m[1]!] = m[2]!.replace(/^["']|["']$/g, "");
  }
  return out;
}

const isAddr = (s: string | undefined): s is string => !!s && /^0x[0-9a-fA-F]{40}$/.test(s);

/** The engine talks to one local node and nothing else (a fork on this machine). */
export const localOnly = (env: NodeJS.ProcessEnv) => env.ANNUM_RPC_ONLY === "1" && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/.test(env.ANNUM_RPC_URL || "");

export const CONTRACT_KEYS = {
  timelock: "ANNUM_TIMELOCK",
  rates: "ANNUM_RATES",
  margin: "ANNUM_MARGIN",
  pools: "ANNUM_POOLS",
  swaps: "ANNUM_SWAPS",
  caps: "ANNUM_CAPS",
  orders: "ANNUM_ORDERS",
  lens: "ANNUM_LENS",
  splitter: "ANNUM_SPLITTER",
  burnPot: "ANNUM_BURN_POT",
  seriesFactory: "ANNUM_SERIES_FACTORY",
  impliedRate: "ANNUM_IMPLIED_RATE",
} as const;

export type Contracts = { [K in keyof typeof CONTRACT_KEYS]: `0x${string}` | null } & { vaults: `0x${string}`[]; feeds: `0x${string}`[] };

export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  const file = env.ANNUM_ADDRESSES_FILE && existsSync(env.ANNUM_ADDRESSES_FILE) ? parseEnvFile(readFileSync(env.ANNUM_ADDRESSES_FILE, "utf8")) : {};
  const pick = (k: string) => {
    const v = env[k] || file[k];
    return isAddr(v) ? (v.toLowerCase() as `0x${string}`) : null;
  };
  const list = (k: string) => (env[k] || file[k] || "").split(",").map((s) => s.trim()).filter(isAddr).map((s) => s.toLowerCase() as `0x${string}`);
  const contracts = Object.fromEntries(Object.entries(CONTRACT_KEYS).map(([k, v]) => [k, pick(v)])) as unknown as Contracts;
  contracts.vaults = list("ANNUM_VAULTS");
  contracts.feeds = list("ANNUM_FEEDS");
  return {
    contracts,
    /** where the indexer starts on Annum's own contracts (their deployment block) */
    startBlock: BigInt(env.ANNUM_START_BLOCK || file.ANNUM_START_BLOCK || "0"),
    dbPath: env.ANNUM_DB_PATH || join(ENGINE_DIR, "data", "annum.sqlite"),
    port: Number(env.PORT || 8788),
    host: env.ANNUM_HOST || "0.0.0.0",
    pollMs: Math.max(1000, Number(env.ANNUM_POLL_MS || 5000)),
    keeperKey: env.ANNUM_KEEPER_KEY || "",
    /** a local fork only: the keepers send from this account, which the local node holds unlocked (no key at all) */
    keeperAccount: localOnly(env) && isAddr(env.ANNUM_KEEPER_ACCOUNT) ? (env.ANNUM_KEEPER_ACCOUNT.toLowerCase() as `0x${string}`) : null,
    botKey: env.ANNUM_BOT_KEY || "",
    /** history is kept for markets with at least this much USDG supplied (raw units); others are listed only */
    historyMinSupply: BigInt(env.ANNUM_HISTORY_MIN_SUPPLY || "1000000000"),
    version: env.ANNUM_VERSION || "dev",
    /** the nodes, in order; keepers sign and send through the first, the same node everything else reads */
    rpcUrls: rpcUrls(env),
    /** USDG's address; only a rehearsal on a local chain sets it */
    usdg: env.ANNUM_USDG && isAddr(env.ANNUM_USDG) ? env.ANNUM_USDG.toLowerCase() : null,
  };
}

export type Config = ReturnType<typeof loadConfig>;
