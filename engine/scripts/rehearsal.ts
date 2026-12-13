// The whole of Annum on a local copy of Robinhood Chain (anvil fork): the contracts deployed by the real deploy
// script and handed to the timelock, the vault's targets moved onto the 180 day pools through the timelock's 48 hours,
// liquidity through the vault, a lock, a 180 day swap, an earn position, a cap and two limit orders, then the engine
// (indexer, API, keepers) run against it, a month passed and the keepers settling, then the rest of 180 days.
// Nothing is sent to the real chain: every transaction goes to the local fork, and the script refuses any other node.
//   cd engine && npx tsx scripts/rehearsal.ts        (needs anvil and forge in ~/.foundry/bin)
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { copyFileSync, existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { createPublicClient, createWalletClient, encodeFunctionData, http, maxUint256, parseAbi, type PublicClient } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { robinhoodChain, USDG, MORPHO, Erc20Abi, AnnumSwapsAbi, AnnumVaultAbi, AnnumCapsAbi, AnnumOrdersAbi, AnnumTimelockAbi, RateOracleAbi, AnnumLensAbi, poolId, initialMargin, formatUsdg, formatRate } from "annum-sdk";
import { Engine } from "../src/engine.js";
import { loadConfig, ENGINE_DIR } from "../src/config.js";
import { openDb } from "../src/db.js";
import { installKeepers } from "../src/keepers/index.js";

const PORT = 8555;
const RPC = `http://127.0.0.1:${PORT}`;
const FOUNDRY = join(process.env.HOME!, ".foundry", "bin");
const CONTRACTS = join(ENGINE_DIR, "..", "contracts");
const USDE = "0xc845da65a020ddca5f132efa8fea79676d8edfdea504226a4c01e7a9e34cddd6" as const;
const SYRUP = "0x919a9b6b94dae7c86620eaf7a08e597aae8a4c3a9e9c7671771fbaf62b6b61c7" as const;
const checks: [string, boolean, string][] = [];
const check = (name: string, ok: boolean, detail = "") => {
  checks.push([name, ok, detail]);
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? `: ${detail}` : ""}`);
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// every default in the engine points at the local fork too, never at the real chain
process.env.ANNUM_RPC_URL = RPC;
process.env.ANNUM_RPC_ONLY = "1";
let anvil: ChildProcess | null = null;
async function main() {
  if (!RPC.startsWith("http://127.0.0.1")) throw new Error("the rehearsal only ever talks to a local fork");
  anvil = spawn("nice", ["-n", "10", join(FOUNDRY, "anvil"), "--fork-url", "https://rpc.mainnet.chain.robinhood.com", "--port", String(PORT), "--silent"], { stdio: "ignore" });
  const pub = createPublicClient({ chain: robinhoodChain, transport: http(RPC) }) as PublicClient;
  for (let i = 0; i < 60; i++) {
    try {
      await pub.getChainId();
      break;
    } catch {
      await sleep(500);
    }
  }
  const rpc = (method: string, params: unknown[] = []) => pub.request({ method, params } as never);
  await rpc("anvil_mine", ["0x1"]); // so latest is an anvil block (the forked head has no blob field)
  check("local fork of Robinhood Chain", (await pub.getChainId()) === 4663);

  // fresh keys only (the well-known dev accounts carry code on the real chain)
  const keys = Object.fromEntries(["deployer", "admin", "guardian", "keeper", "alice", "lp"].map((n) => [n, generatePrivateKey()])) as Record<string, `0x${string}`>;
  const acct = Object.fromEntries(Object.entries(keys).map(([n, k]) => [n, privateKeyToAccount(k)]));
  for (const a of Object.values(acct)) await rpc("anvil_setBalance", [a.address, "0x56BC75E2D63100000"]);
  const wallet = (n: string) => createWalletClient({ chain: robinhoodChain, transport: http(RPC), account: acct[n]! });
  const send = async (n: string, address: `0x${string}`, abi: unknown, functionName: string, args: unknown[] = []) => {
    const hash = await wallet(n).writeContract({ address, abi: abi as never, functionName, args } as never);
    const r = await pub.waitForTransactionReceipt({ hash });
    if (r.status !== "success") throw new Error(`${functionName} reverted`);
    return r;
  };
  const read = <T>(address: `0x${string}`, abi: unknown, functionName: string, args: unknown[] = []) => pub.readContract({ address, abi: abi as never, functionName, args } as never) as Promise<T>;

  // deploy with the real script, then the admin accepts
  const out = join(CONTRACTS, "broadcast", "rehearsal.env");
  if (existsSync(out)) rmSync(out);
  const forge = (script: string, key: string, env: Record<string, string>) =>
    execFileSync("nice", ["-n", "10", join(FOUNDRY, "forge"), "script", script, "--rpc-url", RPC, "--private-key", key, "--broadcast", "--slow", "--threads", "3"], { cwd: CONTRACTS, env: { ...process.env, ...env }, stdio: "pipe", maxBuffer: 64 << 20 }).toString();
  forge("script/Deploy.s.sol:Deploy", keys.deployer!, { ADMIN: acct.admin!.address, GUARDIAN: acct.guardian!.address, MARKETS: `${USDE},${SYRUP}`, OUT: "broadcast/rehearsal.env" });
  const env = Object.fromEntries(readFileSync(out, "utf8").trim().split("\n").map((l) => l.split("=") as [string, string]));
  forge("script/Deploy.s.sol:AcceptOwnership", keys.admin!, env);
  const c = { swaps: env.ANNUM_SWAPS as `0x${string}`, pools: env.ANNUM_POOLS as `0x${string}`, caps: env.ANNUM_CAPS as `0x${string}`, orders: env.ANNUM_ORDERS as `0x${string}`, vault: env.ANNUM_VAULTS as `0x${string}`, rates: env.ANNUM_RATES as `0x${string}`, lens: env.ANNUM_LENS as `0x${string}`, timelock: env.ANNUM_TIMELOCK as `0x${string}` };
  const owner = await read<string>(c.swaps, AnnumSwapsAbi, "owner");
  check("deployed and owned by the timelock", owner.toLowerCase() === c.timelock.toLowerCase(), c.swaps);

  // USDG for the rehearsal wallets, from a holder impersonated on the fork only
  await rpc("anvil_impersonateAccount", [MORPHO.blue]);
  await rpc("anvil_setBalance", [MORPHO.blue, "0x56BC75E2D63100000"]);
  const morphoWallet = createWalletClient({ chain: robinhoodChain, transport: http(RPC), account: MORPHO.blue as `0x${string}` });
  for (const n of ["lp", "alice", "keeper"]) {
    const h = await morphoWallet.writeContract({ address: USDG, abi: Erc20Abi, functionName: "transfer" as never, args: [acct[n]!.address, n === "lp" ? 3_000_000_000_000n : 500_000_000_000n] as never } as never);
    await pub.waitForTransactionReceipt({ hash: h });
  }
  await rpc("anvil_stopImpersonatingAccount", [MORPHO.blue]);

  // the admin moves part of the vault onto the USDe market's 180 day pools: queued, 48 hours, executed
  const borrow180 = poolId(USDE, "borrow", 180n * 86_400n);
  const supply180 = poolId(USDE, "supply", 180n * 86_400n);
  const targets = [poolId(USDE, "borrow", 30n * 86_400n), poolId(USDE, "supply", 30n * 86_400n), borrow180, supply180, poolId(SYRUP, "borrow", 30n * 86_400n), poolId(SYRUP, "supply", 30n * 86_400n)];
  const setTargets = encodeFunctionData({ abi: AnnumVaultAbi, functionName: "setTargets", args: [targets, targets.map(() => 1_500), 1_000] } as never);
  const eta = (await pub.getBlock()).timestamp + 48n * 3600n + 60n;
  await send("admin", c.timelock, AnnumTimelockAbi, "queue", [c.vault, 0n, setTargets, eta]);
  await rpc("evm_increaseTime", [`0x${(48 * 3600 + 120).toString(16)}`]);
  await rpc("anvil_mine", ["0x1"]);
  await send("admin", c.timelock, AnnumTimelockAbi, "execute", [c.vault, 0n, setTargets, eta]);
  const vaultTargets = await read<string[]>(c.vault, AnnumVaultAbi, "targets");
  check("the vault's targets moved onto the 180 day pools through the timelock", vaultTargets.length === 6 && vaultTargets.map((t) => t.toLowerCase()).includes(borrow180));

  // the average needs time; then liquidity comes in through the vault
  await rpc("evm_increaseTime", ["0x1c20"]);
  await rpc("anvil_mine", ["0x1"]);
  for (const m of [USDE, SYRUP]) await send("keeper", c.rates, RateOracleAbi, "poke", [m]);
  await send("lp", USDG, Erc20Abi, "approve", [c.vault, maxUint256]);
  await send("lp", c.vault, AnnumVaultAbi, "deposit", [2_000_000_000_000n, acct.lp!.address]);
  await send("lp", c.vault, AnnumVaultAbi, "rebalance");
  const borrow30 = poolId(USDE, "borrow", 30n * 86_400n);
  const supply30 = poolId(USDE, "supply", 30n * 86_400n);
  const sharesIn = await read<bigint>(c.pools, parseAbi(["function sharesOf(bytes32,address) view returns (uint256)"]), "sharesOf", [borrow30, c.vault]);
  const sharesIn180 = await read<bigint>(c.pools, parseAbi(["function sharesOf(bytes32,address) view returns (uint256)"]), "sharesOf", [borrow180, c.vault]);
  check("vault liquidity placed in the pools, 180 days included", sharesIn > 0n && sharesIn180 > 0n);

  // alice: a swap paying the fixed rate, an earn position, a cap, and two limit orders
  const a = acct.alice!.address;
  for (const s of [c.swaps, c.caps, c.orders]) await send("alice", USDG, Erc20Abi, "approve", [s, maxUint256]);
  const quote = await read<{ lockedRate: bigint; fee: bigint; initialMargin: bigint }>(c.lens, AnnumLensAbi, "lockQuote", [borrow30, "0x0000000000000000000000000000000000000000", 200_000_000_000n]);
  check("lock quote from the deployed lens", quote.lockedRate > 0n, formatRate(quote.lockedRate));
  const now = async () => (await pub.getBlock()).timestamp;
  await send("alice", c.swaps, AnnumSwapsAbi, "open", [{ pool: borrow30, payFixed: true, notional: 200_000_000_000n, margin: 5_000_000_000n, limitRate: quote.lockedRate + 10n ** 15n, lossLimit: 0n, autoRoll: false, rollLimit: 0n, linkLoan: false, recipient: a, deadline: (await now()) + 600n }]);
  const earnQ = await read<{ atEnd: bigint; fixedRate: bigint }>(c.lens, AnnumLensAbi, "earnQuote", [supply30, 100_000_000_000n]);
  await send("alice", c.swaps, AnnumSwapsAbi, "openEarn", [{ pool: supply30, amount: 100_000_000_000n, minRate: 0n, autoRoll: false, rollLimit: 0n, recipient: a, deadline: (await now()) + 600n }]);
  await send("alice", c.caps, AnnumCapsAbi, "buy", [borrow30, 100_000_000_000n, 60_000_000_000_000_000n, 10_000_000_000n, a, (await now()) + 600n]);
  const order = (limit: bigint) => ({ owner: a, kind: 0, payFixed: true, linkLoan: false, autoRoll: false, expiry: Number((Date.now() / 1000) | 0) + 40 * 86_400, pool: borrow30, notional: 50_000_000_000n, margin: 1_500_000_000n, maxFee: 20_000_000n, limitRate: limit, rollLimit: 0n, lossLimit: 0n, tip: 1_000_000n });
  await send("alice", c.orders, AnnumOrdersAbi, "place", [order(quote.lockedRate + 10n ** 16n)]); // reachable now
  await send("alice", c.orders, AnnumOrdersAbi, "place", [order(quote.lockedRate / 2n)]); // not reachable
  // and a swap paying the fixed rate for 180 days
  const q180 = await read<{ lockedRate: bigint; fee: bigint; initialMargin: bigint; term: number }>(c.lens, AnnumLensAbi, "lockQuote", [borrow180, "0x0000000000000000000000000000000000000000", 100_000_000_000n]);
  check("180 day lock quote from the deployed lens", q180.lockedRate > 0n && Number(q180.term) === 180 * 86_400 && q180.initialMargin === initialMargin(100_000_000_000n, 180n * 86_400n), `${formatRate(q180.lockedRate)}, initial margin ${formatUsdg(q180.initialMargin)} USDG`);
  await send("alice", c.swaps, AnnumSwapsAbi, "open", [{ pool: borrow180, payFixed: true, notional: 100_000_000_000n, margin: q180.initialMargin + 3_000_000_000n, limitRate: q180.lockedRate + 10n ** 15n, lossLimit: 0n, autoRoll: false, rollLimit: 0n, linkLoan: false, recipient: a, deadline: (await now()) + 600n }]);
  check("a swap, a 180 day swap, an earn position, a cap and two orders opened", (await read<bigint>(c.swaps, AnnumSwapsAbi, "nextId")) === 4n);

  // the engine against the fork, on a copy of the history database
  const dbFile = join(ENGINE_DIR, "data", "rehearsal.sqlite");
  const real = join(ENGINE_DIR, "data", "annum.sqlite");
  for (const x of [dbFile, `${dbFile}-wal`, `${dbFile}-shm`]) if (existsSync(x)) rmSync(x);
  if (existsSync(real)) {
    const src = openDb(real);
    src.pragma("wal_checkpoint(TRUNCATE)");
    src.close();
    copyFileSync(real, dbFile);
  }
  const cfg = loadConfig({ ANNUM_ADDRESSES_FILE: out, ANNUM_RPC_URL: RPC, ANNUM_RPC_ONLY: "1", ANNUM_KEEPER_KEY: keys.keeper!, ANNUM_DB_PATH: dbFile });
  cfg.port = 0;
  cfg.host = "127.0.0.1";
  const engine = new Engine({ cfg, client: pub, db: openDb(dbFile) });
  if (cfg.rpcUrls.length !== 1 || cfg.rpcUrls[0] !== RPC) throw new Error("the engine would reach a node other than the fork");
  installKeepers(engine);
  // anvil makes a block only per transaction, so nothing would ever be five blocks deep here
  engine.annum.d.confirmations = 0n;
  engine.history.d.confirmations = 0n;
  await engine.discoverOnce();
  await engine.historyOnce(50);
  const n = await engine.annum.step();
  const logs = await pub.request({ method: "eth_getLogs", params: [{ address: c.swaps, fromBlock: `0x${cfg.startBlock.toString(16)}`, toBlock: "latest" }] } as never) as unknown[];
  check("indexer read Annum's events", n > 0, `${n} events, ${logs.length} from the swaps contract, start block ${cfg.startBlock}, cursor ${engine.annum.cursor()}, head ${await pub.getBlockNumber()}, error ${engine.annum.lastError}`);
  await engine.boardOnce();
  await engine.start({ api: true });
  const port = (engine.server!.address() as { port: number }).port;
  const get = async (p: string) => (await fetch(`http://127.0.0.1:${port}${p}`)).json() as Promise<any>;
  const pos = await get(`/api/wallet/${a}/positions`);
  check("indexer: the wallet's positions", pos.positions.length === 4, pos.positions.map((p: { kind: string; id: number }) => `${p.kind} ${p.id}`).join(", "));
  check("indexer: the wallet's orders", pos.orders.length === 2);
  const one = await get("/api/positions/1");
  check("live position figures", one.live?.equity !== undefined && one.live?.close !== null, one.live?.equity ? `equity ${formatUsdg(BigInt(one.live.equity))} USDG` : JSON.stringify(one).slice(0, 200));
  const pools = await get("/api/pools");
  check("pools with live figures: 7, 30, 90 and 180 days on both sides of two markets", pools.pools.length === 16 && pools.pools.some((p: { ready: boolean }) => p.ready) && pools.pools.filter((p: { term: number }) => p.term === 180 * 86_400).length === 4);
  const curve = await get(`/api/curve?market=${USDE}`);
  check("rate curve from the deployed pools, 180 days included", curve.deployed && curve.terms.length === 4 && curve.terms[1].borrow?.rate !== null && curve.terms[3].days === 180 && curve.terms[3].borrow?.rate !== null, curve.terms.map((t: { days: number; borrow: { rate: string } | null }) => `${t.days}d ${t.borrow?.rate ? formatRate(BigInt(t.borrow.rate)) : "-"}`).join(" "));
  const lq = await get(`/api/quote/lock?market=${USDE}&term=30&notional=100000000000`);
  check("lock quote through the API", lq.available === true, formatRate(BigInt(lq.lockedRate)));
  const cq = await get(`/api/quote/cap?market=${USDE}&term=30&notional=100000000000&strike=60000000000000000`);
  check("cap quote through the API", cq.available === true, `cost ${formatUsdg(BigInt(cq.cost))} USDG`);
  const eq = await get(`/api/quote/earn?market=${USDE}&term=30&amount=100000000000`);
  check("earn quote through the API", eq.available === true, `at end ${formatUsdg(BigInt(eq.atEnd))} USDG`);
  const lq180 = await get(`/api/quote/lock?market=${USDE}&term=180&notional=100000000000`);
  const eq180 = await get(`/api/quote/earn?market=${USDE}&term=180&amount=100000000000`);
  check("180 day lock and earn quotes through the API", lq180.available === true && eq180.available === true && lq180.term === 180 * 86_400, `lock ${formatRate(BigInt(lq180.lockedRate))}, earn at end ${formatUsdg(BigInt(eq180.atEnd))} USDG`);
  const vaults = await get("/api/vaults");
  check("vault data", vaults.vaults.length === 1 && BigInt(vaults.vaults[0].totalAssets) > 1_999_000_000_000n, `fees this week ${formatUsdg(BigInt(vaults.vaults[0].fees.week))} USDG`);

  // the order keeper runs the reachable order
  for (const k of engine.keepers.filter((x) => x.name === "orders")) await engine.runKeeper(k);
  await engine.annum.step();
  const after = await get(`/api/wallet/${a}/positions`);
  check("the order keeper ran the reachable order", after.orders.filter((o: { status: string }) => o.status === "executed").length === 1 && after.positions.length === 5);

  // a month later the keepers settle everything
  await rpc("evm_increaseTime", [`0x${(31 * 86_400).toString(16)}`]);
  await rpc("anvil_mine", ["0x1"]);
  for (const k of engine.keepers.filter((x) => x.name === "settle")) await engine.runKeeper(k);
  await engine.annum.step();
  const end = await get(`/api/wallet/${a}/positions`);
  const ended = end.positions.filter((p: { status: string }) => p.status === "ended").length;
  const long = end.positions.find((p: { pool: string }) => p.pool.toLowerCase() === borrow180);
  check("the settle keeper settled every 30 day swap and the cap, and left the 180 day swap running", ended === 4 && long?.status === "open", `${ended} of 5 ended`);
  const owed = await read<bigint>(c.swaps, AnnumSwapsAbi, "owed", [a]);
  check("settlements credited the holder", owed > 0n, `${formatUsdg(owed)} USDG to claim`);
  const earnRow = end.positions.find((p: { earn: number }) => p.earn === 1);
  const fixed = BigInt(earnRow.payout);
  check("the earn position paid at least its fixed amount", fixed >= earnQ.atEnd - 5n, `${formatUsdg(fixed, 6)} vs quoted ${formatUsdg(earnQ.atEnd, 6)} for 30 days (settled a day later, a day more of the same rate)`);
  // the rest of the 180 days: the keepers settle the long swap too
  await rpc("evm_increaseTime", [`0x${(150 * 86_400).toString(16)}`]);
  await rpc("anvil_mine", ["0x1"]);
  for (const k of engine.keepers.filter((x) => x.name === "settle")) await engine.runKeeper(k);
  await engine.annum.step();
  const end180 = await get(`/api/wallet/${a}/positions`);
  const long180 = end180.positions.find((p: { pool: string }) => p.pool.toLowerCase() === borrow180);
  check("180 days on, the settle keeper settled the 180 day swap", long180?.status === "ended" && long180?.ended_how === 1, long180 ? `payout ${formatUsdg(BigInt(long180.payout ?? 0))} USDG` : "not found");
  const kr = await get("/api/keepers");
  check("keeper runs recorded", kr.keepers.some((k: { name: string; lastRunAt: number | null }) => k.name === "settle" && k.lastRunAt));
  await engine.stop();
}

main()
  .catch((e) => {
    console.error(e);
    checks.push(["rehearsal", false, String(e).slice(0, 200)]);
  })
  .finally(() => {
    anvil?.kill("SIGTERM");
    const failed = checks.filter((x) => !x[1]);
    console.log(`\n${checks.length - failed.length} of ${checks.length} checks passed`);
    process.exit(failed.length ? 1 : 0);
  });
