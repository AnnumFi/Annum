// Principal and Yield, walked through on the local fork that scripts/phase1-local.sh runs: the site's own split desk
// (headless Chrome with the local wallet, when Chrome is installed) or the SDK splits USDG of the USDe market's first
// series, a week passes, the interest is claimed, half is recombined, maturity comes and the keeper fixes its index,
// and the rest of the Principal is redeemed at face value. Every step is checked against the chain and the engine.
// It refuses any node but the local one, and sends only from anvil's unlocked account 3: no key anywhere.
//   scripts/phase1-local.sh walk
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createPublicClient, encodeFunctionData, http, type PublicClient } from "viem";
import { Annum, AnnumImpliedRateAbi, AnnumSeriesAbi, AnnumSeriesFactoryAbi, Erc20Abi, USDG, robinhoodChain, gasWithRoom, formatUsdg, formatRate, type SeriesView, type Tx } from "annum-sdk";
import { ENGINE_DIR } from "../src/config.js";

const RPC = process.env.ANNUM_RPC_URL || "http://127.0.0.1:8545";
const ENGINE = process.env.ENGINE || "http://127.0.0.1:8788";
const SITE = process.env.SITE || "http://127.0.0.1:3400";
const VISITOR = (process.env.VISITOR || "0x90F79bf6EB2c4f870365E785982E1f101E93b906") as `0x${string}`;
const AMOUNT = 25_000_000_000n; // 25,000 USDG
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(RPC)) throw new Error("the walk only ever talks to a local fork");

const checks: [string, boolean, string][] = [];
const check = (name: string, ok: boolean, detail = "") => {
  checks.push([name, ok, detail]);
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? `: ${detail}` : ""}`);
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const pub = createPublicClient({ chain: robinhoodChain, transport: http(RPC) }) as PublicClient;
const rpc = <T>(method: string, params: unknown[] = []) => pub.request({ method, params } as never) as Promise<T>;
const annum = new Annum({ engineUrl: ENGINE + "/api", client: pub });
const usdgOf = (a: `0x${string}`) => pub.readContract({ address: USDG, abi: Erc20Abi, functionName: "balanceOf", args: [a] }) as Promise<bigint>;
const chainNow = async () => Number((await pub.getBlock({ blockTag: "latest" })).timestamp);

async function send(txs: Tx[]) {
  for (const t of txs) {
    const gas = gasWithRoom(await pub.estimateGas({ account: VISITOR, to: t.to, data: t.data }));
    const hash = await rpc<`0x${string}`>("eth_sendTransaction", [{ from: VISITOR, to: t.to, data: t.data, gas: `0x${gas.toString(16)}` }]);
    const r = await pub.waitForTransactionReceipt({ hash });
    if (r.status !== "success") throw new Error(`${t.description} reverted`);
  }
}

async function warp(seconds: number) {
  await rpc("evm_increaseTime", [`0x${seconds.toString(16)}`]);
  await rpc("anvil_mine", ["0x1"]);
}

/** The site's split desk, driven like a person: connect the local wallet, type the amount, split. */
async function splitOnTheSite(series: SeriesView): Promise<boolean> {
  const cdp = join(ENGINE_DIR, "..", "web", "test", "cdp.mjs");
  const { launch, open, evaluate, hasChrome } = (await import(cdp)) as { launch: () => Promise<{ close(): Promise<void> }>; open: (c: unknown, url: string, o: object) => Promise<{ done(): Promise<void>; logs: string[] }>; evaluate: (p: unknown, js: string) => Promise<unknown>; hasChrome: () => boolean };
  if (!hasChrome()) return false;
  const wallet = readFileSync(join(ENGINE_DIR, "..", "scripts", "phase1-wallet.js"), "utf8").replace("http://127.0.0.1:8545", RPC);
  const chrome = await launch();
  try {
    const page = await open(chrome, `${SITE}/split?series=${series.address}`, { before: wallet });
    const until = async (js: string, ms = 30_000) => {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        if (await evaluate(page, js)) return true;
        await sleep(300);
      }
      return false;
    };
    await until(`!!document.querySelector('[data-wallet="connect"]')`);
    await evaluate(page, `document.querySelector('[data-wallet="connect"]').click()`);
    await until(`!!document.querySelector('[data-wallet-choice="fun.annumfi.local"]')`);
    await evaluate(page, `document.querySelector('[data-wallet-choice="fun.annumfi.local"]').click()`);
    await until(`/0x90F7/i.test(document.querySelector('.wstep')?.innerText ?? '')`);
    await evaluate(page, `(() => { const i = document.querySelector('input[aria-label="Deposit"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, "${formatUsdg(AMOUNT, 0)}"); i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    const quoted = await until(`[...document.querySelectorAll('.desk .act button')].some((b) => b.textContent === 'Split into Principal and Yield' && !b.disabled)`, 45_000);
    check("the site quotes the split", quoted, String(await evaluate(page, `document.querySelector('.quote .ledger')?.innerText.replace(/\\s+/g, ' ')`)).slice(0, 220));
    if (!quoted) return true;
    await evaluate(page, `[...document.querySelectorAll('.desk .act button')].find((b) => b.textContent === 'Split into Principal and Yield').click()`);
    const done = await until(`/Done\\./.test(document.querySelector('.desk .act')?.innerText ?? '')`, 90_000);
    check("the site's split desk sent the split through the wallet", done, String(await evaluate(page, `document.querySelector('.desk .act')?.innerText.replace(/\\s+/g, ' ')`)).slice(0, 160));
    const holdings = await until(`!!document.querySelector('#series-holdings')`, 40_000);
    check("the page lists the visitor's Principal and Yield", holdings);
    await page.done();
    return true;
  } finally {
    await chrome.close();
  }
}

async function main() {
  check("a local fork of Robinhood Chain", (await pub.getChainId()) === 4663, RPC);
  const c = await annum.contracts();
  check("the engine serves phase one's addresses", !!c.seriesFactory && !!c.impliedRate, `factory ${c.seriesFactory}, implied rate ${c.impliedRate}`);

  // the keeper creates the series as they come due; wait for the USDe market's first one
  let s: SeriesView | undefined;
  for (let i = 0; i < 90 && !s; i++) {
    const l = await annum.series().catch(() => null);
    s = l?.series.filter((x) => !x.matured && x.collateralSymbol === "USDe").sort((a, b) => a.maturity - b.maturity)[0];
    if (!s) await sleep(2000);
  }
  if (!s) throw new Error("no USDe series yet: is the engine's keeper running?");
  // the keeper creates up to twelve a minute and the engine's list refreshes behind requests: give it a few minutes
  let all = (await annum.series()).series;
  for (let i = 0; i < 60 && all.length < 6; i++) {
    await sleep(3000);
    all = (await annum.series()).series;
  }
  const onChain = (await pub.readContract({ address: c.seriesFactory!, abi: AnnumSeriesFactoryAbi, functionName: "seriesCount" })) as bigint;
  check("the keeper created the scheduled series", all.length >= 6, `${onChain} on chain, ${all.length} in the engine's list across ${new Set(all.map((x) => x.market)).size} markets`);
  check("the series has its implied rate on chain", s.implied.ready, `${s.symbol}: ${s.implied.rate ? formatRate(BigInt(s.implied.rate)) : "n/a"} from ${s.implied.source}`);
  // the feed and the implied rate contract, read in one block
  const blockNumber = await pub.getBlockNumber();
  const feed = await pub.readContract({ address: s.feed!, abi: [{ type: "function", name: "latestAnswer", inputs: [], outputs: [{ type: "int256" }], stateMutability: "view" }] as const, functionName: "latestAnswer", blockNumber });
  const direct = (await pub.readContract({ address: c.impliedRate!, abi: AnnumImpliedRateAbi, functionName: "rateOf", args: [s.address], blockNumber })) as readonly [bigint, number, boolean];
  check("its feed answers the implied rate, in AggregatorV3 shape", direct[2] && BigInt(feed) === direct[0], `${formatRate(BigInt(feed))} at block ${blockNumber}`);

  // the split: through the site when Chrome is here, else through the SDK
  const q = await annum.quoteSplit({ series: s.address, amount: AMOUNT });
  check("the engine quotes the split", q.available && BigInt(q.minted!) >= AMOUNT - 2n, `${formatUsdg(BigInt(q.minted ?? 0))} PT and YT; Principal worth ${q.principalValue ? formatUsdg(BigInt(q.principalValue)) : "n/a"} at the implied rate`);
  const usdg0 = await usdgOf(VISITOR);
  const viaSite = await splitOnTheSite(s).catch((e) => (check("the site's split desk", false, String(e).slice(0, 160)), true));
  if (!viaSite) await send(await annum.prepareSplit({ series: s.address, amount: AMOUNT, wallet: VISITOR }));
  const h0 = await annum.readHolding(s.address, VISITOR);
  check(`split ${formatUsdg(AMOUNT)} USDG ${viaSite ? "on the site" : "with the SDK"}`, h0.principal >= AMOUNT - 2n && h0.yield === h0.principal && usdg0 - (await usdgOf(VISITOR)) === AMOUNT, `${formatUsdg(h0.principal)} Principal, ${formatUsdg(h0.yield)} Yield`);
  // the index the visitor's Yield was settled at, as the series recorded it
  const i0 = (await pub.readContract({ address: s.address, abi: AnnumSeriesAbi, functionName: "userIndex", args: [VISITOR] })) as bigint;

  // a week passes; the Yield has collected Morpho's interest
  await warp(7 * 86_400);
  const [sum1, h1] = await Promise.all([annum.readSeries(s.address), annum.readHolding(s.address, VISITOR)]);
  const expected = (h0.yield * sum1.index) / i0 - h0.yield;
  check("a week of Morpho's interest on the Yield", h1.claimableAssets > 0n && (h1.claimableAssets > expected ? h1.claimableAssets - expected : expected - h1.claimableAssets) <= 3n, `${formatUsdg(h1.claimableAssets, 6)} USDG, Morpho's index says ${formatUsdg(expected, 6)}`);
  let before = await usdgOf(VISITOR);
  await send(await annum.prepareClaimInterest({ series: s.address, to: VISITOR }));
  const claimed = (await usdgOf(VISITOR)) - before;
  check("claimed it as USDG", claimed > 0n && claimed + 2n >= h1.claimableAssets, `${formatUsdg(claimed, 6)} USDG`);

  // the engine sees the holding
  await sleep(11_000);
  await annum.walletSeries(VISITOR);
  await sleep(1500);
  const w = await annum.walletSeries(VISITOR);
  const hw = w.holdings.find((x) => x.series === s!.address.toLowerCase());
  check("the engine lists the holding", !!hw && BigInt(hw.principal) === h0.principal, hw ? `${formatUsdg(BigInt(hw.principal))} Principal` : "missing");

  // half recombined
  const half = h0.principal / 2n;
  before = await usdgOf(VISITOR);
  await send(await annum.prepareRecombine({ series: s.address, amount: half, to: VISITOR }));
  const back = (await usdgOf(VISITOR)) - before;
  check("recombined half back into USDG", back + 3n >= half && back <= half + half / 1000n, `${formatUsdg(back, 6)} USDG for ${formatUsdg(half, 6)} of each`);

  // maturity: the keeper fixes the index within a minute
  const left = s.maturity - (await chainNow());
  await warp(left + 60);
  let mi = 0n;
  for (let k = 0; k < 50 && mi === 0n; k++) {
    mi = (await pub.readContract({ address: s.address, abi: AnnumSeriesAbi, functionName: "maturityIndex" })) as bigint;
    if (mi === 0n) await sleep(3000);
  }
  check("the keeper fixed the maturity index", mi > 0n, mi > 0n ? mi.toString() : "not yet: calling checkpoint");
  if (mi === 0n) await send([{ chainId: 4663, to: s.address, data: encodeFunctionData({ abi: AnnumSeriesAbi, functionName: "checkpoint" }), value: 0n, description: "checkpoint" }]);

  // the rest of the Principal redeemed at face value, and the last of the interest claimed
  const rest = (await annum.readHolding(s.address, VISITOR)).principal;
  before = await usdgOf(VISITOR);
  await send(await annum.prepareRedeem({ series: s.address, amount: rest, to: VISITOR }));
  const red = (await usdgOf(VISITOR)) - before;
  check("Principal redeemed at maturity, one USDG a unit", red + 2n >= rest && red <= rest + rest / 10_000n, `${formatUsdg(red, 6)} USDG for ${formatUsdg(rest, 6)} Principal`);
  before = await usdgOf(VISITOR);
  await send(await annum.prepareClaimInterest({ series: s.address, to: VISITOR }));
  check("and the Yield's interest to maturity", (await usdgOf(VISITOR)) > before, `${formatUsdg((await usdgOf(VISITOR)) - before, 6)} USDG`);
  const end = await annum.readSeries(s.address);
  check("the series is backed to the end", end.totalShares >= end.reserveShares, `${end.totalShares} shares held, ${end.reserveShares} kept for Principal`);

  // the site serves the series from the local engine
  const page = await (await fetch(`${SITE}/split`)).text();
  check("the site's split page shows the series", page.includes("USDe / USDG") && page.includes("Every series"));
  const road = await (await fetch(`${SITE}/roadmap`)).text();
  check("the roadmap marks phase one built", road.includes('data-state="built"'));

  const failed = checks.filter((x) => !x[1]);
  console.log(`\n${checks.length - failed.length} of ${checks.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
