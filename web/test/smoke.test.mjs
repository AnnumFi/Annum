// Builds the site (unless SMOKE_SKIP_BUILD=1), serves it against the stub engine and checks the real HTML of every
// page: status codes, hostile paths, the words on the page, every link and anchor, the chrome, the share card, and
// (when Chrome is installed) a phone-sized pass, practice mode and the wallet button. Headless only.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { toFunctionSelector } from "viem";
import { startStub, live, pooled, practice, MARKET, MARKET_2, UNKNOWN_MARKET, NVDA, SPY, SWAPS, SERIES_1 } from "./stub-engine.mjs";
import { launch, open, evaluate, hasChrome } from "./cdp.mjs";

const WEB = join(dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 3500 + Math.floor(Math.random() * 300);
const SITE = `http://127.0.0.1:${PORT}`;
let stub;
let site;
let chrome;

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function up(url, ms = 90_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      if ((await fetch(url)).status < 500) return;
    } catch {}
    await wait(300);
  }
  throw new Error("the site did not start");
}

before(async () => {
  stub = await startStub(0);
  const env = { ...process.env, ENGINE_URL: `http://127.0.0.1:${stub.port}`, BUILD_CPUS: process.env.BUILD_CPUS || "2", NEXT_TELEMETRY_DISABLED: "1" };
  if (process.env.SMOKE_SKIP_BUILD !== "1") execFileSync("npx", ["next", "build"], { cwd: WEB, stdio: "ignore", env });
  site = spawn("npx", ["next", "start", "-H", "127.0.0.1", "-p", String(PORT)], { cwd: WEB, env, stdio: "ignore", detached: true });
  await up(SITE + "/");
  if (hasChrome()) chrome = await launch();
});

after(async () => {
  await chrome?.close();
  // the whole process group: npx and the next server it started
  try {
    if (site?.pid) process.kill(-site.pid, "SIGTERM");
  } catch {}
  stub?.server.close();
  stub?.server.closeAllConnections?.();
});

const cache = new Map();
const get = async (p) => {
  if (cache.has(p)) return cache.get(p);
  const r = await fetch(SITE + p, { redirect: "manual" });
  const out = { status: r.status, html: await r.text(), type: r.headers.get("content-type") || "" };
  cache.set(p, out);
  return out;
};
/** What a visitor reads: the HTML without scripts, styles and tags. */
const seen = (html) => html.replace(/<!-- -->/g, "").replace(/<script[\s\S]*?<\/script>/g, " ").replace(/<style[\s\S]*?<\/style>/g, " ").replace(/<[^>]+>/g, " ").replace(/&#x27;|&apos;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");

// the long dash and the en dash, by their code points
const LONG_DASH = new RegExp("[" + String.fromCharCode(0x2014, 0x2013) + "]");

const PAGES = ["/", "/markets", `/markets/${MARKET}`, "/loan", "/lock", "/earn", "/split", "/caps", "/curve", "/orders", "/portfolio", "/liquidity", "/token", "/status", "/stats", "/contracts", "/roadmap", "/practice", "/legal/terms", "/legal/privacy", "/legal/risk", "/docs/sdk", "/docs/mcp", "/docs/api"];
const HOSTILE = ["/nope", "/markets/0x123", "/markets/" + "zz".repeat(33), `/markets/${UNKNOWN_MARKET}`, `/markets/${MARKET.toUpperCase()}`, `/markets/${MARKET}/extra`, "/legal/nope", "/.env", "/markets/%00", "/lock/..%2f..%2fetc%2fpasswd", "/api/engine/state", "/api/engine/wallet/0x123/loans", "/api/engine/markets/0x123", "/api/engine/..%2f..%2fetc%2fpasswd", "/api/engine/board/extra", "/wp-admin", "/admin"];

test("every page answers 200 with its own title", async () => {
  const titles = new Set();
  for (const p of PAGES) {
    const { status, html, type } = await get(p);
    assert.equal(status, 200, p);
    assert.match(type, /text\/html/, p);
    const title = html.match(/<title>([^<]*)<\/title>/)?.[1] ?? "";
    assert.ok(title.includes("Annum"), `${p} title: ${title}`);
    titles.add(title);
    assert.equal((html.match(/<h1[\s>]/g) || []).length, 1, `${p} has one h1`);
    assert.ok(html.length < 600_000, `${p} is ${html.length} bytes`);
  }
  assert.equal(titles.size, PAGES.length, "every title is its own");
});

test("hostile and unknown paths answer 404", async () => {
  for (const p of HOSTILE) {
    const { status } = await get(p);
    assert.equal(status, 404, `${p} answered ${status}`);
  }
});

test("no long dashes and no forbidden words on any page", async () => {
  const j = (...parts) => parts.join("");
  // other chains are never named: Annum is on Robinhood Chain only
  const chains = new RegExp(`\\b(${["ethereum", j("arbi", "trum"), "optimism", "polygon", j("sol", "ana"), "avalanche", "bnb chain"].join("|")})\\b`, "i");
  const words = /\b(demo|sample|example|guaranteed?|passive income|value accrual|lorem|placeholder|coming soon)\b/i;
  for (const p of [...PAGES, "/nope"]) {
    const { html } = await get(p);
    const t = seen(html);
    assert.ok(!LONG_DASH.test(html), `${p} has a long dash`);
    const w = t.match(words);
    assert.equal(w, null, `${p} says "${w && w[0]}"`);
    const c = t.match(chains);
    assert.equal(c, null, `${p} names "${c && c[0]}"`);
    assert.ok(!/undefined|NaN|\[object Object\]/.test(t), `${p} shows a broken value: ${t.match(/.{30}(undefined|NaN|\[object Object\]).{30}/)?.[0]}`);
  }
});

test("the token's tax and split are never on the site", async () => {
  for (const p of PAGES) {
    const t = seen((await get(p)).html);
    assert.ok(!/\b\d{1,2}\s*\/\s*\d{1,2}\s*(split|share)|\b(nine|9)0\s*%/i.test(t), `${p} shows a split`);
    assert.ok(!/trading tax|\btax(ed)?\b(?! advice)/i.test(t), `${p} mentions the token tax`);
  }
  const token = seen((await get("/token")).html);
  assert.ok(token.includes("bought back and burned"), "the token page says it is bought back and burned");
  assert.ok(/Not launched yet|\$ANNUM · Live/.test(token), "the token page says whether $ANNUM is out yet");
  const home = seen((await get("/")).html);
  assert.ok(home.includes("$ANNUM"), "the header shows $ANNUM");
});

test("every nav anchor exists and every internal link leads to a page", async () => {
  const links = new Set();
  for (const p of PAGES) {
    const { html } = await get(p);
    const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
    for (const [, href] of html.matchAll(/<a [^>]*href="([^"]*)"/g)) {
      if (href === "#" || /^(https?:|mailto:)/.test(href)) continue;
      const [path, hash] = href.split("#");
      if (!path && hash) assert.ok(ids.has(hash), `${p}: the anchor #${hash} has no target`);
      else if (path) links.add(href);
    }
  }
  assert.ok(links.size >= 17, `only ${links.size} internal links found`);
  for (const href of links) {
    const [path, hash] = href.split("#");
    const { status, html } = await get(path);
    assert.equal(status, 200, `the link ${href} answers ${status}`);
    if (hash) assert.ok(html.includes(`id="${hash}"`), `${href}: no such anchor`);
  }
  // the homepage's chapters, as its index lists them
  const home = (await get("/")).html;
  for (const id of ["floating", "lock", "earn", "caps", "underneath", "liquidity", "builders", "token"]) {
    assert.ok(home.includes(`id="${id}"`), `the homepage lost #${id}`);
    assert.ok(home.includes(`href="#${id}"`), `the chapter index lost #${id}`);
  }
});

test("the chrome is the same on every page: wordmark, section nav, GitHub and X, Launch app, the edition toggle, the menu, a footer", async () => {
  for (const p of PAGES) {
    const { html } = await get(p);
    const header = html.slice(html.indexOf("<header"), html.indexOf("</header>"));
    assert.match(header, /class="brand"[^>]*href="\/"/, `${p}: the wordmark links home`);
    assert.ok(header.indexOf('class="brand"') < header.indexOf('class="nav"'), `${p}: the wordmark comes first`);
    for (const href of ["/markets", "/loan", "/lock", "/earn", "/split", "/caps", "/liquidity", "/practice", "/roadmap", "/stats"]) assert.ok(header.includes(`href="${href}"`), `${p}: the nav lacks ${href}`);
    assert.match(header, /<a class="ic" href="https:\/\/github\.com\/AnnumFi\/Annum"[^>]*aria-label="GitHub"/, `${p}: GitHub icon`);
    assert.match(header, /<a class="ic" href="https:\/\/x\.com\/AnnumFi"[^>]*aria-label="X"/, `${p}: X icon`);
    assert.match(header, /class="buy" href="\/lock"[^>]*>Launch app</, `${p}: Launch app`);
    assert.ok(header.includes('id="theme-toggle"'), `${p}: the edition toggle`);
    assert.ok(header.includes('aria-controls="menu"'), `${p}: the menu button`);
    assert.ok(html.includes('<footer class="ft"'), `${p}: the footer`);
    assert.ok(!/class="[^"]*sidebar/.test(html), `${p}: a sidebar`);
    const on = [...header.matchAll(/<a [^>]*aria-current="page"[^>]*>/g)];
    assert.ok(on.length <= 1, `${p}: more than one page is marked`);
  }
  const menu = (await get("/")).html;
  for (const href of ["/orders", "/portfolio", "/token", "/status", "/stats", "/contracts", "/roadmap", "/legal/risk", "/legal/terms", "/legal/privacy"]) assert.ok(menu.includes(`href="${href}"`), `the menu and footer lack ${href}`);
});

test("the roadmap answers 200 and lists ten phases of four parts, the first marked built, none live, and no dates", async () => {
  const { status, html } = await get("/roadmap");
  assert.equal(status, 200);
  const phases = html.split('<section class="rm-ph"').slice(1);
  assert.equal(phases.length, 10, "ten phases");
  const names = ["Principal and Yield", "The rate AMM", "Stock token rates", "Every market", "Protection", "The position market", "Vault strategies", "Fixed rate credit", "Builders, agents and mobile", "The rate of Robinhood Chain"];
  phases.forEach((p, i) => {
    const n = String(i + 1).padStart(2, "0");
    assert.ok(p.startsWith(` id="phase-${n}"`), `phase ${n} has its anchor`);
    assert.ok(seen(p).includes(`${n} ${names[i]}`), `phase ${n} is ${names[i]}`);
    assert.equal((p.split("</section>")[0].match(/<li[\s>]/g) || []).length, 4, `phase ${n} has four parts`);
    assert.ok(html.includes(`href="#phase-${n}"`), `the index lists phase ${n}`);
    const state = p.match(/data-state="([a-z]+)"/)?.[1];
    assert.equal(state, i === 0 ? "built" : "planned", `phase ${n} is ${i === 0 ? "built" : "planned"}`);
  });
  // phase one: its marker in the index and on its chapter, and a way to see it
  assert.equal((html.match(/class="rm-st" data-state="built"/g) || []).length, 2, "phase one is marked built in the index and on its chapter");
  assert.ok(!html.includes('data-state="live"'), "no phase is marked live");
  assert.ok(phases[0].includes('href="/split"'), "phase one links what was built");
  const t = seen(html.slice(html.indexOf("<main"), html.indexOf("</main>")));
  assert.ok(t.includes("Ten phases · One built"), "the page says one phase is built");
  assert.ok(!/\b(live now|is live|now live|shipped|launched)\b/i.test(t), "no phase is marked live");
  assert.ok(!/\b(20\d\d|Q[1-4]|january|february|march|april|june|july|august|september|october|november|december|weeks?|months? from)\b/i.test(t), "no dates and no timelines");
  assert.ok(!/\d\s?%|real money/i.test(t), "no percentage");
  // in the menu on every page (its wide and its full list) and in the footer
  const home = (await get("/")).html;
  assert.equal((home.match(/href="\/roadmap"/g) || []).length, 4, "the roadmap is in the header, both menus and the footer");
});

test("Principal and Yield before deployment: the split is closed with a plain reason, the dates the rule sets are listed, and the copy has no colons", async () => {
  const { status, html } = await get("/split");
  assert.equal(status, 200);
  const main = html.slice(html.indexOf("<main"), html.indexOf("</main>"));
  const t = seen(main);
  for (const w of ["One deposit, two halves.", "Every series", "Principal is the deposit, fixed.", "Yield is the interest, floating.", "Recombine any time.", "The dates are a rule.", "Opens when the contracts are live", "Your Principal and Yield"]) assert.ok(t.includes(w), `/split lacks "${w}"`);
  const b = main.match(/<button[^>]*>Split into Principal and Yield<\/button>/)?.[0] ?? "";
  assert.ok(b.includes("disabled"), "the split is disabled before the contracts are live");
  const dates = [...main.matchAll(/<li><small>(monthly|quarterly)<\/small>/g)].map((m) => m[1]);
  assert.ok(dates.length >= 5 && dates.length <= 7, `the schedule lists ${dates.length} dates`);
  assert.equal(dates.filter((d) => d === "quarterly").length, 4, "four quarter-ends");
  assert.ok(!/[^0-9]:[^0-9/]/.test(t.replace(/https?:\/\/\S+/g, "")), `no colons in the copy: ${t.match(/.{30}[^0-9]:[^0-9/].{30}/)?.[0]}`);
  assert.ok(!/market price/i.test(t.replace(/not a market price|There is no market for these tokens/gi, "")), "the implied rate is never called a market price");
  // the homepage, the portfolio and the menu point here
  const home = (await get("/")).html;
  assert.ok(seen(home).includes("Or split it in two.") && home.includes('href="/split"'), "the homepage mentions the split");
  assert.ok(seen((await get("/portfolio")).html).includes("Principal and Yield"), "the portfolio has a place for Principal and Yield");
  for (const p of ["/docs/sdk", "/docs/mcp", "/docs/api"]) assert.ok(/prepareSplit|prepare_split|\/api\/series/.test(seen((await get(p)).html)), `${p} documents Principal and Yield`);
});

test("Principal and Yield, live: series with their implied rates, a split sent as approve then split, and a wallet's holdings with claim, recombine and redeem", { skip: !hasChrome() && "Chrome is not installed" }, async () => {
  live.on = true;
  const forget = "try{localStorage.removeItem('annum-wallet')}catch(e){};";
  try {
    const html = await (await fetch(SITE + "/split")).text();
    const t = seen(html);
    assert.ok(t.includes("3.84%") && t.includes("3.86%"), "each open series shows its implied rate");
    assert.ok(t.includes("Morpho's 6 hour average, no pool has a price yet"), "and where it comes from");
    assert.equal((html.match(/<tr><td class="nm">TESTA \/ USDG<small>Ends/g) || []).length, 2, "two open series listed, the matured one left out");
    const opened = await open(chrome, SITE + "/split", { scale: 1, before: forget + FAKE_CHAIN + fakeWallet(false) });
    const page = { ...opened, done: async () => { await evaluate(opened, forget).catch(() => {}); await opened.done(); } };
    await evaluate(page, `document.querySelector('[data-wallet="connect"]').click()`);
    await wait(500);
    await evaluate(page, `document.querySelector('[data-wallet-choice="injected"]').click()`);
    await until(page, `/3\.84%/.test(document.querySelector('.quote').innerText) && /PT/.test(document.querySelector('.quote').innerText)`);
    const q = (await text(page, ".quote")).replace(/\s+/g, " ");
    for (const w of ["Implied fixed rate 3.84%", "Principal you get", "Yield you get", "Principal is worth today", "about 34.88 USDG"]) assert.ok(q.includes(w), `the quote lacks "${w}": ${q}`);
    await until(page, `[...document.querySelectorAll('.act button')].some((b) => b.textContent === 'Split into Principal and Yield' && !b.disabled)`);
    await evaluate(page, clickText(".act button", "Split into Principal and Yield"));
    await until(page, `/Done\\./.test(document.querySelector('.desk .act').innerText)`, 30_000);
    const sent = JSON.parse(await evaluate(page, `JSON.stringify(window.__sent)`));
    assert.deepEqual(sent.map((c) => c.to.toLowerCase()), [USDG_TOKEN, SERIES_1], "approve USDG for the series, then split");
    assert.equal(sent[0].data.slice(0, 10), SEL.approve);
    assert.equal(sent[0].data.slice(10, 74), SERIES_1.slice(2).padStart(64, "0"), "the approval is for the series itself");
    assert.equal(sent[1].data.slice(0, 10), sel("split(uint256,address)"));
    assert.equal(BigInt("0x" + sent[1].data.slice(10, 74)), 10_000_000_000n, "the 10,000 USDG typed");
    assert.ok(sent.every((c) => c.from === WALLET && c.gas === "0xad994"), "every call with gas room");
    // the wallet's holdings, with what it can do about each
    await until(page, `!!document.querySelector('#series-holdings')`);
    const rows = await evaluate(page, `document.querySelector('#series-holdings').textContent`);
    for (const w of ["Claim interest", "Recombine", "Redeem", "1.2346", "Matured"]) assert.ok(rows.includes(w), `the holdings lack "${w}"`);
    assert.deepEqual(page.logs, []);
    await page.done();
  } finally {
    live.on = false;
  }
});

test("the stats page leads with the rate feeds and downloads, counts practice trades honestly, and never shows an empty pool", async () => {
  const fresh = async (p) => (await fetch(SITE + p)).text();
  const html = await fresh("/stats");
  const main = html.slice(html.indexOf("<main"), html.indexOf("</main>"));
  const t = seen(main);
  // rates first, then downloads, then practice
  const at = (w) => main.indexOf(`<h3>${w}</h3>`);
  assert.ok(at("Fixed against floating") > 0 && at("Fixed against floating") < at("The SDK and the MCP server") && at("The SDK and the MCP server") < at("Practice trades"), "the order of the sections");
  // one compact table: a row per market with its four terms, Morpho's rates now and one chart, and one time it was read
  const table = main.slice(main.indexOf('<table class="tbl st-rt"'), main.indexOf("</table>", main.indexOf('<table class="tbl st-rt"')));
  assert.equal((table.match(/<tr>/g) || []).length, 3, "a header row and one row per market");
  assert.equal((table.match(/class="big st-t"/g) || []).length, 8, "four terms for each market");
  assert.equal((main.match(/<svg class="st-spark"/g) || []).length, 2, "one chart per market");
  assert.equal((main.match(/Updated \d/g) || []).length, 1, "one updated time for the whole table");
  for (const w of ["TESTA / USDG", "TESTB / USDG", "4.27%", "4.25%", "3.83% to lend", "2 markets · 4 terms", "annum-sdk", "annum-mcp", "635"]) assert.ok(t.includes(w), `the stats page lacks "${w}"`);
  // the feeds revert while their pools are empty: nothing says they are live or readable now
  assert.ok(!/rate feeds? · live|already read|each of annum's rate feeds/i.test(t), "the page claims the feeds are live");
  // the downloads are a running total from the first publish, not a month of empty days
  assert.ok(main.includes('class="st-ch st-total"'), "the downloads running total");
  // nothing that reads as an empty pool, no burns, and practice is never called anything but practice
  assert.ok(!/\b(TVL|total value locked|locked value|liquidity of|\$0\b|0 USDG|burn|buyback|bought back|volume|real trades?|demo|sample|fake|test)\b/i.test(t), `the stats page says "${t.match(/\b(TVL|total value locked|locked value|liquidity of|\$0\b|0 USDG|burn|buyback|bought back|volume|real trades?|demo|sample|fake|test)\b/i)?.[0]}"`);
  assert.ok(!/[^\s]:\s/.test(t.replace(/https?:\/\//g, "")), `a colon in the copy: ${t.match(/.{30}[^\s]:\s.{30}/)?.[0]}`);
  // a fresh counter: the charts at zero and no count in big numbers
  assert.ok(!main.includes('id="practice-counts"'), "no practice counts before there are any");
  assert.ok(!/class="v">0</.test(main), "no zero in big numbers");
  assert.equal((main.match(/class="st-bars"/g) || []).length, 2, "both practice charts are drawn");
  // every footnote is at most two sentences
  for (const [, n] of main.matchAll(/<p class="tbl-n">([\s\S]*?)<\/p>/g)) assert.ok((seen(n).match(/[.!?](\s|$)/g) || []).length <= 2, `a footnote of more than two sentences: ${seen(n)}`);
  assert.ok(main.includes('href="/practice"'), "it leads to practice mode");
  // with trades counted, the figures appear
  practice.on = true;
  try {
    const now = seen(await fresh("/stats"));
    for (const w of ["Today 4", "Last 7 days 11", "All time 27", "Open now 9", "Lock a rate 15", "Earn a fixed rate 8", "Rate cap 4", "30 days 13", "TESTA / USDG, 30 days 9"]) assert.ok(now.includes(w), `with trades the stats page lacks "${w}"`);
    assert.ok(/practice trades?/i.test(now));
  } finally {
    practice.on = false;
  }
  // in the header, both menus and the footer
  const home = (await get("/")).html;
  assert.equal((home.match(/href="\/stats"/g) || []).length, 4, "stats is in the header, both menus and the footer");
});

test("the engine proxy takes practice events by POST and nothing else", async () => {
  const post = (path, body, type = "application/json") => fetch(SITE + path, { method: "POST", headers: { "content-type": type }, body });
  const n = practice.events.length;
  const ok = await post("/api/engine/practice", JSON.stringify({ ref: "0123456789abcdef", action: "opened", kind: "lock", market: MARKET, days: 30, size: "10k" }));
  assert.equal(ok.status, 200);
  assert.equal(practice.events.length, n + 1);
  assert.equal((await post("/api/engine/board", "{}")).status, 405, "no other POST passes");
  assert.equal((await post("/api/engine/practice", "x".repeat(2000))).status, 413, "a large body is refused");
  for (const p of ["/api/engine/stats/practice", "/api/engine/stats/rates", "/api/engine/stats/downloads"]) assert.equal((await fetch(SITE + p)).status, 200, p);
});

test("the share card is 1200 x 630 and every page points at it", async () => {
  const r = await fetch(SITE + "/og.png");
  assert.equal(r.status, 200);
  const b = Buffer.from(await r.arrayBuffer());
  assert.equal(b.subarray(1, 4).toString(), "PNG");
  assert.equal(b.readUInt32BE(16), 1200, "width");
  assert.equal(b.readUInt32BE(20), 630, "height");
  for (const p of PAGES) {
    const { html } = await get(p);
    assert.match(html, /property="og:image" content="[^"]*\/og\.png"/, `${p} share card`);
    assert.match(html, /property="og:image:width" content="1200"/, `${p} card width`);
    assert.match(html, /property="og:image:height" content="630"/, `${p} card height`);
    assert.match(html, /name="twitter:card" content="summary_large_image"/, `${p} X card`);
    const d = html.match(/<meta name="description" content="([^"]*)"/)?.[1] ?? "";
    assert.ok(d.length > 60 && d.length < 320, `${p} description is ${d.length} characters`);
  }
});

test("the pages show the engine's real figures", async () => {
  const home = seen((await get("/")).html);
  assert.ok(home.includes("$225.0M"), "the homepage shows what is lent (the board's two markets)");
  assert.ok(home.includes("4.25"), "the homepage shows the largest market's borrow rate");
  assert.ok(!home.includes("137,000,000") && !/Lent on Morpho|Annum Folio|Plate I /i.test(home), "the hero's photograph carries no caption, block or side text");
  const head = (await get("/")).html;
  const hd = head.slice(head.indexOf("<header"), head.indexOf("</header>"));
  const order = ['aria-label="GitHub"', 'aria-label="X"', 'id="theme-toggle"', 'class="buy"'].map((k) => hd.indexOf(k));
  assert.deepEqual(order, [...order].sort((a, b) => a - b), "GitHub, X, the edition toggle, then Launch app");
  assert.ok(hd.lastIndexOf("<a ") === hd.indexOf('<a class="buy"'), "Launch app is the last item in the header");
  const board = seen((await get("/markets")).html);
  for (const w of ["TESTA / USDG", "TESTB / USDG", "4.25%", "6.50%", "4.27%", "$225.0M", "518"]) assert.ok(board.includes(w), `the board lacks ${w}`);
  const market = seen((await get(`/markets/${MARKET}`)).html);
  for (const w of ["TESTA", "4.25%", "91.5%", "554,000", MARKET]) assert.ok(market.includes(w), `the market page lacks ${w}`);
  assert.ok(/low \d\.\d\d%, high \d\.\d\d%/.test(market), "the market page draws its history");
  const status = seen((await get("/status")).html);
  for (const w of ["Everything is current", "137,000,000", "100.0% of 540 checks passed", "Poke", "Burn", "Keeper wallet 0x0000...11ce (keeper, burn): 0.0415 ETH for gas.", "0.0012 ETH for gas. Low on gas."]) assert.ok(status.includes(w), `the status page lacks ${w}`);
  const contracts = seen((await get("/contracts")).html);
  for (const w of ["0x9d53d5e3bd5e8d4cbfa6db1ca238aea02e651010", "0x5fc5360d0400a0fd4f2af552add042d716f1d168", "RateOracle", "AnnumBurnPot", "4663"]) assert.ok(contracts.includes(w), `the contracts page lacks ${w}`);
});

test("every term picker and every list of terms has 7, 30, 90 and 180 days, and nothing says three terms", async () => {
  const TERMS = [7, 30, 90, 180];
  for (const p of ["/lock", "/earn", "/caps", "/orders", "/practice"]) {
    const { html } = await get(p);
    // every segmented control on the page; the term picker is the one that starts at 7 days
    const segs = html.split('class="seg"').slice(1).map((b) => [...b.slice(0, b.indexOf("</span>")).matchAll(/>(\d+)<small>days?<\/small><\/button>/g)].map((m) => Number(m[1])));
    const days = segs.find((d) => d[0] === 7 && d.includes(90)) ?? [];
    assert.deepEqual(days, TERMS, `${p}: the term picker offers ${days.join(", ")}`);
  }
  const home = (await get("/")).html;
  const text = seen(home);
  assert.ok(text.includes("Annum fixes yours for 7, 30, 90 or 180 days"), "the hero names all four terms");
  // the buttons just after each picker's id (nothing else with a button follows them closely)
  const pick = (id) => { const at = home.indexOf(`id="${id}"`); return [...home.slice(at, at + 1500).replace(/<!-- -->/g, "").matchAll(/<button[^>]*>(\d+)(?: d)?<\/button>/g)].map((m) => Number(m[1])); };
  assert.deepEqual(pick("term-opt"), TERMS, "the homepage sentence offers every term");
  assert.deepEqual(pick("earn-opt"), TERMS, "the homepage ledger offers every term");
  for (const d of TERMS) assert.ok(text.includes(`Past ${d} days`), `the homepage's Fig. 6 lacks the past ${d} days`);
  assert.ok(text.includes("over the last 7, 30, 90 and 180 days") && text.includes("4 Terms served") && text.includes("7, 30, 90 and 180 day pools") && text.includes("8 Pools a vault") && text.includes("Each market has its own vault"), "the homepage's figures name four terms and a vault per market");
  assert.ok(seen((await get("/liquidity")).html).includes("Each market's vault starts spread across its eight pools: 7, 30, 90 and 180 days"), "the liquidity page says every term has liquidity from the first deposit");
  assert.ok(seen((await get("/curve")).html).includes("7, 30, 90 and 180 days"), "the curve page names four terms");
  assert.ok(seen((await get(`/markets/${MARKET}`)).html).includes("7, 30, 90 and 180 days"), "the market page names four terms");
  assert.match((await get("/")).html, /<meta name="description" content="[^"]*7, 30, 90 or 180 days/, "the site's description");
  for (const p of PAGES) {
    const t = seen((await get(p)).html);
    const stale = t.match(/7, 30 (or|and) 90\b|three terms|the three prices|365 day/i);
    assert.equal(stale, null, `${p} still says "${stale && stale[0]}"`);
  }
});

test("before deployment contract buttons are disabled with a plain reason, and empty lists say why", async () => {
  for (const [p, label] of [["/lock", "Lock this rate"], ["/earn", "Deposit at a fixed rate"], ["/split", "Split into Principal and Yield"], ["/caps", "Buy this cap"], ["/orders", "Place the order"], ["/liquidity", "Deposit into the vault"], ["/token", "Buy on Pons"]]) {
    const { html } = await get(p);
    const b = html.match(new RegExp(`<button[^>]*>${label}</button>`))?.[0] ?? "";
    assert.ok(b.includes("disabled"), `${p}: "${label}" is not disabled`);
    assert.match(seen(html), /Opens when (the (contracts are|token is|vault is) (live|deployed)|\$ANNUM launches)/, `${p}: no reason given`);
  }
  assert.ok(seen((await get("/curve")).html).includes("No pools yet"), "the curve page explains its empty pools");
  assert.ok(seen((await get("/liquidity")).html).includes("No vault yet"), "the liquidity page explains its empty vaults");
  assert.ok(/No burns yet|Not launched yet/.test(seen((await get("/token")).html)), "the token page explains its empty burn log");
  assert.ok(seen((await get("/contracts")).html).includes("Not deployed yet"), "the contracts page says what is not deployed");
});

test("the legal pages say what they must", async () => {
  const terms = seen((await get("/legal/terms")).html);
  for (const w of ["at your own risk", "can lose all of their value", "Nothing on this site is financial, investment, legal or tax advice", "Nothing here is a promise", "Do not use Annum where using it is prohibited"]) assert.ok(terms.includes(w), `the terms lack "${w}"`);
  const risk = seen((await get("/legal/risk")).html);
  for (const w of ["Margin and liquidation", "one hour auction", "What a cap covers", "25 points", "The timelock", "48 hours", "The circuit breaker", "15 points", "never locks you in"]) assert.ok(risk.includes(w), `the risk page lacks "${w}"`);
  const privacy = seen((await get("/legal/privacy")).html);
  for (const w of ["no accounts", "no tracking", "local storage", "practice trade is counted"]) assert.ok(privacy.includes(w), `the privacy page lacks "${w}"`);
  const home = seen((await get("/")).html);
  assert.ok(home.includes("at your own risk"), "the footer carries the own-risk line");
});

test("the engine proxy passes the read-only routes and the stream", async () => {
  const b = await (await fetch(SITE + "/api/engine/board")).json();
  assert.equal(b.rows.length, 2);
  const q = await (await fetch(`${SITE}/api/engine/quote/lock?market=${MARKET}&term=30&notional=25000000000`)).json();
  assert.equal(q.available, false);
  const ac = new AbortController();
  const s = await fetch(SITE + "/api/engine/stream", { signal: ac.signal });
  assert.match(s.headers.get("content-type") || "", /text\/event-stream/);
  ac.abort();
  const post = await fetch(SITE + "/api/engine/board", { method: "POST" });
  assert.equal(post.status, 405);
  const headers = (await fetch(SITE + "/")).headers;
  assert.equal(headers.get("x-frame-options"), "DENY");
  assert.equal(headers.get("x-content-type-options"), "nosniff");
});

test("on a phone no page is wider than the screen, nothing logs an error, and the menu opens", { skip: !hasChrome() && "Chrome is not installed" }, async () => {
  for (const p of PAGES) {
    const page = await open(chrome, SITE + p, { phone: true, scale: 1, before: p === "/loan" ? FAKE_CHAIN : "" });
    const w = JSON.parse(await evaluate(page, `JSON.stringify({ w: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth })`));
    assert.equal(w.cw, 390, `${p}: the phone is 390 wide`);
    assert.ok(w.w <= w.cw, `${p}: ${w.w} px of page on a ${w.cw} px screen`);
    assert.deepEqual(page.logs, [], `${p} logged: ${page.logs.join(" | ")}`);
    if (p === "/" || p === "/lock") {
      assert.equal(await evaluate(page, `document.getElementById('menu').hidden`), true, `${p}: the menu starts closed`);
      await evaluate(page, `document.querySelector('.menu-b').click()`);
      await wait(400);
      const m = JSON.parse(await evaluate(page, `(() => { const m = document.getElementById('menu'); const r = m.getBoundingClientRect(); return JSON.stringify({ hidden: m.hidden, links: [...m.querySelectorAll('a')].filter((a) => a.offsetParent).length, w: r.width, top: r.top, expanded: document.querySelector('.menu-b').getAttribute('aria-expanded') }); })()`));
      assert.equal(m.hidden, false, `${p}: the menu opens`);
      assert.equal(m.expanded, "true");
      assert.equal(m.links, 22, `${p}: the menu lists every page`);
      assert.equal(m.w, 390, `${p}: the menu spans the screen`);
    }
    await page.done();
  }
});

test("the edition toggle swaps the photographs and is remembered", { skip: !hasChrome() && "Chrome is not installed" }, async () => {
  const page = await open(chrome, SITE + "/", { scale: 1 });
  const read = () => evaluate(page, `JSON.stringify({ theme: document.documentElement.dataset.theme, night: getComputedStyle(document.getElementById('hero-image-night')).opacity, day: getComputedStyle(document.getElementById('hero-image-day')).opacity, plateNight: !!document.getElementById('plate-image-night'), plateDay: !!document.getElementById('plate-image-day'), saved: localStorage.getItem('annum-theme') })`).then(JSON.parse);
  const a = await read();
  assert.deepEqual([a.theme, a.night, a.day, a.plateNight, a.plateDay], ["dark", "1", "0", true, true]);
  await evaluate(page, `document.getElementById('theme-toggle').click()`);
  await wait(1600);
  const b = await read();
  assert.deepEqual([b.theme, b.night, b.day, b.saved], ["light", "0", "1", "light"]);
  await page.done();
});

test("practice mode starts with 25,000, opens a position against the live rate and keeps it in the browser", { skip: !hasChrome() && "Chrome is not installed" }, async () => {
  const page = await open(chrome, SITE + "/practice", { scale: 1, before: "try{if(!sessionStorage.getItem('k')){localStorage.removeItem('annum-practice-v1');sessionStorage.setItem('k','1')}}catch(e){}" });
  const balance = () => evaluate(page, `document.getElementById('practice-balance').textContent`);
  assert.equal(await balance(), "25,000.00");
  assert.match(await evaluate(page, `document.body.innerText`), /Practice mode: no wallet, no funds, this browser only/i);
  await evaluate(page, `document.getElementById('practice-open').click()`);
  await wait(500);
  // a 30 day lock on 10,000: the margin (102.191781) and the fee (1.643836) leave the balance
  assert.equal(await balance(), "24,896.16");
  assert.equal(await evaluate(page, `document.querySelectorAll('#practice-open-list tbody tr').length`), 1);
  const stored = JSON.parse(await evaluate(page, `localStorage.getItem('annum-practice-v1')`));
  assert.equal(stored.positions.length, 1);
  // the opening is counted for the stats page: the six fields and nothing about the visitor
  const sent = practice.events.at(-1)?.body;
  assert.deepEqual(Object.keys(sent ?? {}).sort(), ["action", "days", "kind", "market", "ref", "size"], `the practice event: ${JSON.stringify(sent)}`);
  assert.deepEqual({ ...sent, ref: undefined }, { ref: undefined, action: "opened", kind: "lock", market: MARKET, days: 30, size: "10k" });
  assert.equal(sent.ref, stored.positions[0].ref, "the event carries the position's own random ref");
  assert.match(sent.ref, /^[0-9a-f]{16}$/);
  const sentText = JSON.stringify(practice.events.at(-1));
  assert.ok(!/0x[0-9a-f]{40}(?![0-9a-f])|balance|wallet/i.test(JSON.stringify(sent)), `the event says more than it should: ${sentText}`);
  assert.equal(stored.positions[0].kind, "lock");
  assert.equal(stored.positions[0].index0, "1019954625694649679", "opened at Morpho's live borrow index");
  await evaluate(page, `location.reload()`);
  await wait(2500);
  assert.equal(await balance(), "24,896.16", "the balance survives a reload");
  assert.equal(await evaluate(page, `document.querySelectorAll('#practice-open-list tbody tr').length`), 1, "the position survives a reload");
  // closing at once returns the margin less the fee for the time left
  await evaluate(page, `[...document.querySelectorAll('#practice-open-list button')].find((b) => b.textContent === 'Close').click()`);
  await wait(500);
  assert.equal(await evaluate(page, `document.querySelectorAll('#practice-open-list tbody tr').length`), 0);
  assert.deepEqual(practice.events.at(-1)?.body, { ...sent, action: "closed" }, "closing is counted against the same ref");
  const end = Number((await balance()).replace(/,/g, ""));
  assert.ok(end > 24_990 && end < 25_000, `closing returned the balance to ${end}`);
  // a 180 day lock on 10,000: the margin (10% a year over 180 days plus 0.2%: 513.150685) and the fee (9.863014)
  await evaluate(page, `[...document.querySelectorAll('.seg button')].find((b) => b.textContent === '180days').click()`);
  await wait(300);
  await evaluate(page, `document.getElementById('practice-open').click()`);
  await wait(500);
  const after180 = Number((await balance()).replace(/,/g, ""));
  assert.ok(Math.abs(end - 523.013699 - after180) <= 0.011, `a 180 day lock takes its margin and fee: ${end} to ${after180}`);
  assert.match(await evaluate(page, `document.querySelector('#practice-open-list tbody tr').textContent`), /180 days/);
  const long = JSON.parse(await evaluate(page, `localStorage.getItem('annum-practice-v1')`)).positions.find((p) => p.days === 180);
  assert.equal(long.maturity - long.openedAt, 180 * 86_400, "it ends 180 days after it opened");
  await page.done();
});

test("a lookback longer than a market's history covers what there is and says so", { skip: !hasChrome() && "Chrome is not installed" }, async () => {
  const page = await open(chrome, `${SITE}/markets/${MARKET_2}`, { scale: 1 });
  await evaluate(page, `[...document.querySelectorAll('.tabs button')].find((b) => b.textContent === '180 days ago').click()`);
  let note = "";
  for (let i = 0; i < 20 && !note; i++) {
    await wait(300);
    note = await evaluate(page, `document.getElementById('lookback-short')?.textContent || ''`);
  }
  assert.match(note, /so these figures cover the 120 days since, not 180\./);
  assert.match(await evaluate(page, `document.body.innerText`), /Had you locked 180 days ago/i);
  assert.deepEqual(page.logs, []);
  await page.done();
});

// ---------- the loan desk ----------

const USDG_TOKEN = "0x5fc5360d0400a0fd4f2af552add042d716f1d168";
const MORPHO_BLUE = "0x9d53d5e3bd5e8d4cbfa6db1ca238aea02e651010";
const WALLET = "0x00000000000000000000000000000000000000a1";
const sel = (sig) => toFunctionSelector(sig);
const MP = "(address,address,address,address,uint256)";
const SEL = {
  params: sel("idToMarketParams(bytes32)"),
  market: sel("market(bytes32)"),
  position: sel("position(bytes32,address)"),
  price: sel("price()"),
  rate: sel(`borrowRateView(${MP},(uint128,uint128,uint128,uint128,uint128,uint128))`),
  balanceOf: sel("balanceOf(address)"),
  allowance: sel("allowance(address,address)"),
  approve: sel("approve(address,uint256)"),
  supplyCollateral: sel(`supplyCollateral(${MP},uint256,address,bytes)`),
  borrow: sel(`borrow(${MP},uint256,uint256,address,address)`),
};
// A model of the chain inside the page: the site's reads of Robinhood Chain are answered here, so no test ever touches
// the real node. Both markets lend USDG at an LLTV of 62.5%; one token of collateral is worth exactly 180 USDG; the
// wallet holds 25 tokens of each collateral, no USDG, and has approved nothing.
const FAKE_CHAIN = `(() => {
  const S = ${JSON.stringify(SEL)};
  const w = (v) => BigInt(v).toString(16).padStart(64, "0");
  const call = (to, data) => {
    const s = data.slice(0, 10);
    if (s === S.params) return w("${USDG_TOKEN}") + w(data.slice(10, 74) === "${MARKET.slice(2)}" ? "${NVDA}" : "${SPY}") + w("0x" + "22".repeat(20)) + w("0x2bd3d5965b26b51814ac95127b2b80dd6ccc0fa1") + w(625000000000000000n);
    if (s === S.market) return w(200000000000000n) + w(200000000000000000000n) + w(180000000000000n) + w(180000000000000000000n) + w(1700000000n) + w(0);
    if (s === S.position) return w(0) + w(0) + w(0);
    if (s === S.price) return w(180n * 10n ** 24n);
    if (s === S.rate) return w(1000000000n);
    if (s === S.balanceOf) return w(to.toLowerCase() === "${USDG_TOKEN}" ? 0 : 25n * 10n ** 18n);
    if (s === S.allowance) return w(0);
    return "";
  };
  const answer = (q) => {
    if (q.method === "eth_chainId") return "0x1237";
    if (q.method === "eth_blockNumber") return "0x9";
    if (q.method === "eth_getBlockByNumber") return { number: "0x9", timestamp: "0x6553f100", hash: "0x" + "09".repeat(32), parentHash: "0x" + "08".repeat(32), transactions: [], gasLimit: "0x1", gasUsed: "0x0", size: "0x1", difficulty: "0x0", totalDifficulty: "0x0", nonce: "0x0000000000000000", logsBloom: "0x", extraData: "0x", miner: "0x" + "00".repeat(20), uncles: [] };
    if (q.method === "eth_call") return "0x" + call(q.params[0].to, q.params[0].data);
    return null;
  };
  const real = window.fetch;
  window.__rpc = 0;
  window.fetch = function (url, init) {
    if (!String(url && url.url ? url.url : url).includes("rpc.mainnet.chain.robinhood.com")) return real.apply(this, arguments);
    window.__rpc++;
    const body = JSON.parse(init.body);
    const one = (q) => ({ jsonrpc: "2.0", id: q.id, result: answer(q) });
    return Promise.resolve(new Response(JSON.stringify(Array.isArray(body) ? body.map(one) : one(body)), { status: 200, headers: { "content-type": "application/json" } }));
  };
})();`;
// A wallet in the page that records what it is asked. With batch, it reports EIP-5792 support and takes
// wallet_sendCalls; without, it does not know those methods, as an older wallet would not.
const fakeWallet = (batch) => `window.__calls=[];window.__sent=[];window.ethereum={request:async function(a){window.__calls.push(a.method);
  if(a.method==='eth_requestAccounts'||a.method==='eth_accounts')return ['${WALLET}'];
  if(a.method==='eth_chainId')return '0x1237';
  if(a.method==='wallet_getCapabilities'||a.method==='wallet_sendCalls'||a.method==='wallet_getCallsStatus'){
    if(!${batch}){var e=new Error('The method does not exist / is not available.');e.code=-32601;throw e}
    if(a.method==='wallet_getCapabilities')return {'0x1237':{atomic:{status:'supported'}}};
    if(a.method==='wallet_sendCalls'){window.__sent.push(a.params[0]);return {id:'0xb47c4'}}
    return {status:200,atomic:true,receipts:[{transactionHash:'0x'+'aa'.repeat(32),status:'0x1'}]};
  }
  if(a.method==='eth_estimateGas'){window.__estimated=(window.__estimated||0)+1;return '0x7f290'}
  if(a.method==='eth_sendTransaction'){window.__sent.push(a.params[0]);return '0x'+String(window.__sent.length).padStart(64,'0')}
  if(a.method==='eth_getTransactionReceipt')return {status:'0x1'};
  return null},on:function(){},removeListener:function(){}};`;
// type into one of the desk's fields the way a person does, so React hears it
const typeInto = (label, value) => `(() => { const i = document.querySelector('input[aria-label="${label}"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, ${JSON.stringify(value)}); i.dispatchEvent(new Event('input', { bubbles: true })); })()`;
const clickText = (selector, text) => `[...document.querySelectorAll('${selector}')].find((b) => b.textContent.trim() === ${JSON.stringify(text)}).click()`;
const until = async (page, expr, ms = 15_000) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await evaluate(page, expr);
    if (v || Date.now() > end) return v;
    await wait(250);
  }
};
async function loanDesk(batch, path = "/loan") {
  // a wallet connected in an earlier test is forgotten first, and again when this page closes
  const forget = "try{localStorage.removeItem('annum-wallet')}catch(e){};";
  const opened = await open(chrome, SITE + path, { scale: 1, before: forget + FAKE_CHAIN + fakeWallet(batch) });
  const page = { ...opened, done: async () => { await evaluate(opened, forget).catch(() => {}); await opened.done(); } };
  await evaluate(page, `document.querySelector('[data-wallet="connect"]').click()`);
  await wait(500);
  await evaluate(page, `document.querySelector('[data-wallet-choice="injected"]').click()`);
  await until(page, `/1,800\\.00 USDG/.test(document.querySelector('.quote').innerText)`);
  return page;
}
const text = (page, selector = "body") => evaluate(page, `document.querySelector('${selector}').innerText`);
const steps = (page) => evaluate(page, `JSON.stringify([...document.querySelectorAll('[data-loan="steps"] li')].map((l) => [l.querySelector('span').textContent, l.querySelector('small')?.textContent ?? '', l.dataset.state ?? '']))`).then(JSON.parse);

test("the loan page, before anything is deployed: real Morpho figures, no rate shown, and borrowing alone still offered", async () => {
  const { html } = await get("/loan");
  const t = seen(html);
  for (const w of ["Borrow at a rate that stays put.", "Fixed-rate loan", "What your wallet will do, in order", "Post 10.0000 NVDA on Morpho", "Borrow 500.00 USDG from Morpho", "Lock 500.00 USDG at the fixed rate for 30 days", "No live Morpho USDG market takes USDG or TSLA as collateral today.", "Morpho liquidates at", "A safe loan to value."]) assert.ok(t.includes(w), `the loan page lacks "${w}"`);
  const seg = html.slice(html.indexOf('data-loan="collateral"'));
  const buttons = [...seg.slice(0, seg.indexOf("</span>")).matchAll(/<button([^>]*)>([A-Z]+)<\/button>/g)].map((m) => [m[2], /disabled/.test(m[1])]);
  assert.deepEqual(buttons, [["USDG", true], ["NVDA", false], ["TSLA", true], ["SPY", false]], "a collateral with no live market cannot be picked");
  const b = html.match(/<button[^>]*>Borrow and lock<\/button>/)?.[0] ?? "";
  assert.ok(b.includes("disabled"), "Borrow and lock is disabled before the contracts are live");
  const days = html.split('class="seg"').slice(1).map((b) => [...b.slice(0, b.indexOf("</span>")).matchAll(/>(\d+)<small>days?<\/small><\/button>/g)].map((m) => Number(m[1]))).find((d) => d[0] === 7) ?? [];
  assert.deepEqual(days, [7, 30, 90, 180], "the loan desk offers every term");
  assert.ok(!/\d% (a year )?fee|fee of \d/i.test(t), "no fee percentage on the loan page");
  const home = seen((await get("/")).html);
  assert.ok(home.includes("Fixed-rate loans in one step.") && (await get("/")).html.includes('href="/loan"'), "the homepage has the section and links the desk");
  assert.ok((await get("/lock")).html.includes('href="/loan"'), "the lock page points at the loan desk");
  for (const p of ["/docs/sdk", "/docs/mcp"]) assert.ok(seen((await get(p)).html).includes(p.endsWith("sdk") ? "prepareFixedLoan" : "prepare_fixed_loan"), `${p} documents the fixed loan`);
});

test("the loan desk leads with the collateral of markets Annum has a rate pool for, then the stock tokens", async () => {
  pooled.on = true;
  try {
    const { html } = await get("/loan?pooled");
    const t = seen(html);
    const seg = html.slice(html.indexOf('data-loan="collateral"'));
    const buttons = [...seg.slice(0, seg.indexOf("</span>")).matchAll(/<button([^>]*)>([A-Za-z]+)<\/button>/g)].map((m) => [m[2], /disabled/.test(m[1]), /class="on"/.test(m[1])]);
    assert.deepEqual(buttons, [["USDe", false, true], ["USDG", true, false], ["NVDA", false, false], ["TSLA", true, false], ["SPY", false, false]], "the market with a pool comes first and is the one picked");
    for (const w of ["Annum has a rate pool for USDe.", "USDe / USDG", "Post 1,000.0000 USDe on Morpho", "Lock 500.00 USDG at the fixed rate for 30 days"]) assert.ok(t.includes(w), `the loan page lacks "${w}"`);
  } finally {
    pooled.on = false;
  }
});

test("the loan desk with a wallet that batches: the loan to value, one wallet_sendCalls with approve, supplyCollateral, borrow, approve, lock", { skip: !hasChrome() && "Chrome is not installed" }, async () => {
  live.on = true;
  try {
    const page = await loanDesk(true);
    await until(page, `/4\\.40%/.test(document.querySelector('.quote').innerText)`);
    const q = (await text(page, ".quote")).replace(/\s+/g, " ");
    // 10 tokens at 180 USDG back 500 USDG: 27.8% of value, safe to 50.0% (four fifths of 62.5%)
    for (const w of ["NVDA / USDG", "Collateral value 1,800.00 USDG", "Loan to value 27.8%", "Safe up to 50.0%", "Morpho liquidates at 62.5%", "NVDA can fall 55.6% before liquidation", "Fixed rate 4.40%", "Margin held by the lock 5.11 USDG", "Fee, paid once 0.08 USDG", "USDG in your wallet after 494.81 USDG", "fixed 1.89USDG"]) assert.ok(q.toLowerCase().includes(w.toLowerCase()), `the quote lacks "${w}": ${q}`);
    assert.match(await text(page, ".form"), /Up to 900\.00 USDG keeps this loan at a safe loan to value/);
    assert.equal(await evaluate(page, `!!document.querySelector('[data-loan="no-rate"]')`), false, "no notice while a rate is quoted");

    // past the safe loan to value the button closes and says the most that is safe
    await evaluate(page, typeInto("Borrow", "900.01"));
    await until(page, `/past the safe loan to value/.test(document.querySelector('.act').innerText)`);
    assert.match(await text(page, ".act"), /That is past the safe loan to value\. This collateral borrows up to 900\.00 USDG/);
    assert.equal(await evaluate(page, `[...document.querySelectorAll('.act button')].find((b) => b.textContent === 'Borrow and lock').disabled`), true);
    await evaluate(page, typeInto("NVDA to post", "26"));
    await until(page, `/holds 25\\.0000 NVDA/.test(document.querySelector('.act').innerText)`);
    await evaluate(page, typeInto("NVDA to post", "10"));
    await evaluate(page, typeInto("Borrow", "500"));
    await until(page, `[...document.querySelectorAll('.act button')].some((b) => b.textContent === 'Borrow and lock' && !b.disabled)`);
    assert.deepEqual((await steps(page)).map((s) => s[0]), ["Approve NVDA for Morpho", "Post 10.0000 NVDA on Morpho", "Borrow 500.00 USDG from Morpho", "Approve USDG for the lock", "Lock 500.00 USDG at the fixed rate for 30 days"]);

    await evaluate(page, clickText(".act button", "Borrow and lock"));
    await until(page, `/Done\\./.test(document.querySelector('.act').innerText)`);
    const calls = JSON.parse(await evaluate(page, `JSON.stringify(window.__calls)`));
    assert.deepEqual(calls.filter((m) => m.startsWith("wallet_") || m === "eth_sendTransaction").slice(0, 3), ["wallet_getCapabilities", "wallet_sendCalls", "wallet_getCallsStatus"], "capabilities first, then one batch");
    assert.ok(!calls.includes("eth_sendTransaction"), "nothing is sent one by one when the wallet batches");
    const sent = JSON.parse(await evaluate(page, `JSON.stringify(window.__sent)`));
    assert.equal(sent.length, 1, "one batch");
    assert.equal(sent[0].from, WALLET);
    assert.equal(sent[0].chainId, "0x1237");
    assert.equal(sent[0].atomicRequired, true, "all or nothing");
    assert.deepEqual(sent[0].calls.map((c) => c.to.toLowerCase()), [NVDA, MORPHO_BLUE, MORPHO_BLUE, USDG_TOKEN, SWAPS]);
    assert.deepEqual(sent[0].calls.slice(0, 4).map((c) => c.data.slice(0, 10)), [SEL.approve, SEL.supplyCollateral, SEL.borrow, SEL.approve]);
    assert.ok(sent[0].calls.every((c) => c.value === "0x0"));
    // the borrow's amount is the 500 USDG typed, in units; the collateral the 10 tokens
    assert.equal(BigInt("0x" + sent[0].calls[2].data.slice(10 + 64 * 5, 10 + 64 * 6)), 500_000_000n);
    assert.equal(BigInt("0x" + sent[0].calls[1].data.slice(10 + 64 * 5, 10 + 64 * 6)), 10n * 10n ** 18n);
    assert.ok(sent[0].calls[4].data.includes((500_000_000n).toString(16).padStart(64, "0")), "the lock covers exactly what is borrowed");
    assert.deepEqual((await steps(page)).map((s) => s[2]), ["done", "done", "done", "done", "done"]);
    assert.match(await text(page, '[data-loan="steps"]'), /One signature, sent together/i);
    assert.deepEqual(page.logs, []);
    await page.done();
  } finally {
    live.on = false;
  }
});

test("the loan desk with a wallet that cannot batch: the same five steps one after another, numbered, each waited for", { skip: !hasChrome() && "Chrome is not installed" }, async () => {
  live.on = true;
  try {
    const page = await loanDesk(false);
    await until(page, `[...document.querySelectorAll('.act button')].some((b) => b.textContent === 'Borrow and lock' && !b.disabled)`);
    await evaluate(page, clickText(".act button", "Borrow and lock"));
    // part way through: an earlier step is done while a later one still waits
    const mid = await until(page, `(() => { const s = [...document.querySelectorAll('[data-loan="steps"] li')].map((l) => l.dataset.state); return s.includes('done') && s.includes('wait') ? JSON.stringify(s) : '' })()`);
    assert.ok(mid, "the list shows progress step by step");
    assert.match(await text(page, '[data-loan="steps"]'), /This wallet cannot batch, so it asks for each step/i);
    await until(page, `/Done\\./.test(document.querySelector('.act').innerText)`, 30_000);
    const calls = JSON.parse(await evaluate(page, `JSON.stringify(window.__calls)`));
    assert.ok(calls.indexOf("wallet_getCapabilities") < calls.indexOf("eth_sendTransaction"), "capabilities are checked first");
    assert.ok(!calls.includes("wallet_sendCalls"), "no batch is tried on a wallet that cannot");
    const sent = JSON.parse(await evaluate(page, `JSON.stringify(window.__sent)`));
    assert.deepEqual(sent.map((c) => c.to.toLowerCase()), [NVDA, MORPHO_BLUE, MORPHO_BLUE, USDG_TOKEN, SWAPS], "the same calls in the same order");
    assert.deepEqual(sent.slice(0, 4).map((c) => c.data.slice(0, 10)), [SEL.approve, SEL.supplyCollateral, SEL.borrow, SEL.approve]);
    assert.ok(sent.every((c) => c.from === WALLET));
    // each step is estimated on its own, only after the step before it has its receipt, and sent with room: an
    // estimate of 520,848 (0x7f290) goes out as a limit of 711,060 (0xad994)
    assert.deepEqual(sent.map((c) => c.gas), Array(5).fill("0xad994"), "every step carries a gas limit with room");
    const order = calls.filter((m) => ["eth_estimateGas", "eth_sendTransaction", "eth_getTransactionReceipt"].includes(m)).join(" ").replace(/(eth_getTransactionReceipt ?)+/g, "receipt ").trim();
    assert.equal(order, Array(5).fill("eth_estimateGas eth_sendTransaction receipt").join(" "), "estimate, send, wait, for each step in turn");
    assert.deepEqual((await steps(page)).map((s) => s[2]), ["done", "done", "done", "done", "done"]);
    assert.equal(await evaluate(page, `document.querySelectorAll('.act a.lnk').length`), 5, "a link to each transaction");
    assert.deepEqual(page.logs, []);
    await page.done();
  } finally {
    live.on = false;
  }
});

test("the loan desk with no rate: it says so, never shows one, waits by default, and borrows only when asked", { skip: !hasChrome() && "Chrome is not installed" }, async () => {
  live.on = true;
  try {
    const page = await loanDesk(true, `/loan?market=${MARKET_2}`);
    await until(page, `!!document.querySelector('[data-loan="no-rate"]')`);
    const notice = (await text(page, '[data-loan="no-rate"]')).replace(/\s+/g, " ");
    assert.match(notice, /Not available yet\. This pool has no liquidity yet\. Borrowing on Morpho still works\./i);
    assert.match(notice, /Nothing is sent\. This page asks for the rate again every 20 seconds/);
    const q = (await text(page, ".quote")).replace(/\s+/g, " ");
    assert.match(q, /SPY \/ USDG/);
    assert.match(q, /Fixed rate Not available yet/i);
    assert.match(q, /Margin held by the lock Shown with the rate/i);
    assert.match(q, /if the rate never moved/i);
    assert.ok(!/4\.40%/.test(q) && !/\d{4}, fixed/i.test(q), "no fixed rate or fixed cost is shown");
    assert.equal(await evaluate(page, `[...document.querySelectorAll('.act button')].find((b) => b.textContent === 'Borrow and lock').disabled`), true, "waiting sends nothing");
    assert.match(await text(page, ".act"), /The fixed rate is not available yet/);

    await evaluate(page, clickText('[data-loan="no-rate"] button', "Borrow only"));
    await until(page, `[...document.querySelectorAll('.act button')].some((b) => b.textContent === 'Borrow only' && !b.disabled)`);
    assert.match(await text(page, '[data-loan="no-rate"]'), /You borrow now at Morpho's floating rate/);
    assert.match((await text(page, ".quote")).replace(/\s+/g, " "), /Fixed rate Not locked/i);
    assert.deepEqual((await steps(page)).map((s) => s[0]), ["Approve SPY for Morpho", "Post 10.0000 SPY on Morpho", "Borrow 500.00 USDG from Morpho"]);
    await evaluate(page, clickText(".act button", "Borrow only"));
    await until(page, `/Done\\./.test(document.querySelector('.act').innerText)`);
    const sent = JSON.parse(await evaluate(page, `JSON.stringify(window.__sent)`));
    assert.deepEqual(sent[0].calls.map((c) => c.to.toLowerCase()), [SPY, MORPHO_BLUE, MORPHO_BLUE], "the Morpho loan alone");
    assert.ok(!JSON.stringify(sent).toLowerCase().includes(SWAPS), "no call to Annum when nothing is locked");
    assert.deepEqual(page.logs, []);
    await page.done();
  } finally {
    live.on = false;
  }
});

const SENTENCE = "Rates open when this market has liquidity. Provide it and earn from every trade";

test("liquidity is an action in the menu, beside Lock, Earn and Caps, and the homepage has its chapter with the vaults' own figures", async () => {
  const fresh = async (p) => (await fetch(SITE + p)).text();
  const html = await fresh("/");
  const header = html.slice(html.indexOf("<header"), html.indexOf("</header>"));
  const nav = [...header.slice(header.indexOf('class="nav"')).matchAll(/<a [^>]*href="(\/[a-z]*)"/g)].map((m) => m[1]).slice(0, 11);
  assert.deepEqual(nav, ["/token", "/markets", "/loan", "/lock", "/earn", "/split", "/caps", "/liquidity", "/practice", "/roadmap", "/stats"]);
  const group = (title) => { const at = html.indexOf(`>${title}</span>`); return html.slice(at, html.indexOf("</ul>", at)); };
  assert.ok(group("Fix a rate").includes('href="/liquidity"'), "liquidity sits with the actions");
  assert.ok(!group("Read the market").includes('href="/liquidity"'), "liquidity is not under Read the market");

  const chapter = (h) => h.slice(h.indexOf('<section class="ch" id="liquidity"'), h.indexOf('<section class="ch" id="builders"'));
  const before = chapter(html);
  assert.ok(seen(before).includes("Stand behind the fixed rate."), "the chapter's title");
  assert.ok(seen(before).includes("No vault is live yet."), "before deployment the chapter shows no vault and says so");
  assert.ok(before.includes('href="/liquidity"'), "the chapter links the liquidity page");
  for (const w of ["Swap fees, cap premiums and the pools' side of every swap", "can be a loss"]) assert.ok(seen(before).includes(w), `the chapter lacks "${w}"`);
  assert.ok(!/\d\s?%/.test(seen(before)), "no percentage in the chapter");

  live.on = true;
  try {
    const now = chapter(await fresh("/"));
    const rows = [...now.matchAll(/<td class="nm">([^<]+)<small>([^<]+)<\/small><\/td><td class="big">([^<]+)<\/td><td>([^<]+)<\/td>/g)].map((m) => m.slice(1, 5));
    assert.deepEqual(rows, ["USDe", "syrupUSDG", "mGLO", "mGLO-2", "spUSDG"].map((s) => [`${s} market`, `aLIQ-${s}`, "0", "1.0000"]), "five vaults with what they hold and their share price");
    assert.ok(now.includes('href="/liquidity"'));
    assert.ok(!seen(now).includes("No vault is live yet."));
  } finally {
    live.on = false;
  }
});

test("a desk whose market has no liquidity says rates open with liquidity and leads to the liquidity page, and never shows a rate", { skip: !hasChrome() && "Chrome is not installed" }, async () => {
  // before deployment there is no pool to fill, so the notice is not shown
  for (const p of ["/lock", "/earn", "/caps"]) assert.ok(!(await get(p)).html.includes("data-no-liquidity"), `${p}: the notice shows before deployment`);
  live.on = true;
  try {
    for (const [path, label, row] of [["/lock", "Lock this rate", /Locked rate Opens with liquidity/i], ["/earn", "Deposit at a fixed rate", /Fixed rate Opens with liquidity/i], ["/caps", "Buy this cap", /caps open when this market has liquidity/i]]) {
      const page = await open(chrome, `${SITE}${path}?market=${MARKET_2}`, { scale: 1, before: FAKE_CHAIN });
      await until(page, `!!document.querySelector('[data-no-liquidity]')`);
      const notice = (await text(page, "[data-no-liquidity]")).replace(/\s+/g, " ");
      assert.ok(notice.includes(SENTENCE), `${path}: the notice reads "${notice}"`);
      assert.match(notice, /can also lose/, `${path}: the notice says a vault can lose`);
      assert.equal(await evaluate(page, `document.querySelector('[data-no-liquidity] a').getAttribute('href')`), "/liquidity", `${path}: the button leads to /liquidity`);
      assert.equal(await evaluate(page, `[...document.querySelectorAll('.act button')].find((b) => b.textContent === ${JSON.stringify(label)}).disabled`), true, `${path}: the action stays closed`);
      assert.match(await text(page, ".act"), /This pool has no liquidity yet/, `${path}: the reason under the button`);
      assert.match((await text(page, ".quote")).replace(/\s+/g, " "), row, `${path}: the quote panel`);
      assert.deepEqual(page.logs, []);
      await page.done();
    }
    // a market whose pool does quote shows its rate and no notice
    const page = await open(chrome, `${SITE}/lock?market=${MARKET}`, { scale: 1, before: FAKE_CHAIN });
    await until(page, `/4\\.40%/.test(document.querySelector('.quote').innerText)`);
    assert.equal(await evaluate(page, `!!document.querySelector('[data-no-liquidity]')`), false, "a market with a rate shows no notice");
    await page.done();
    // the loan desk's own notice names the same doorway
    const loan = await loanDesk(true, `/loan?market=${MARKET_2}`);
    await until(loan, `!!document.querySelector('[data-loan="no-rate"] [data-no-liquidity]')`);
    assert.ok((await text(loan, '[data-loan="no-rate"]')).replace(/\s+/g, " ").includes(SENTENCE));
    assert.equal(await evaluate(loan, `document.querySelector('[data-loan="no-rate"] a').getAttribute('href')`), "/liquidity");
    await loan.done();
  } finally {
    live.on = false;
  }
});

test("the header fits with its eleven links on a wide screen", { skip: !hasChrome() && "Chrome is not installed" }, async () => {
  for (const width of [1181, 1280, 1440]) {
    const page = await open(chrome, SITE + "/loan", { scale: 1, before: FAKE_CHAIN });
    await page.send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: false });
    await wait(400);
    const m = JSON.parse(await evaluate(page, `(() => { const hd = document.getElementById('hd'); const nav = hd.querySelector('.nav'); const tops = [...nav.querySelectorAll('a')].map((a) => Math.round(a.getBoundingClientRect().top)); const brand = hd.querySelector('.brand').getBoundingClientRect(); return JSON.stringify({ page: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, links: tops.length, rows: new Set(tops).size, gap: Math.round(nav.getBoundingClientRect().left - brand.right), right: Math.round(hd.querySelector('.buy').getBoundingClientRect().right) }); })()`));
    assert.equal(m.links, 11);
    assert.equal(m.rows, 1, `${width}: the nav wraps`);
    assert.ok(m.page <= m.cw, `${width}: the page is wider than the screen`);
    assert.ok(m.gap >= 24, `${width}: the nav runs into the wordmark (${m.gap}px)`);
    assert.ok(m.right <= width, `${width}: Launch app is cut off`);
    await page.done();
  }
});

test("the wallet button: a phone with no wallet goes to the MetaMask app on this page, a desktop to the download", { skip: !hasChrome() && "Chrome is not installed" }, async () => {
  // phone: the deep link is read at the tap, never in the server's HTML
  assert.ok(!(await get("/portfolio")).html.includes("metamask.app.link"), "no deep link in the server's HTML");
  const phone = await open(chrome, SITE + "/portfolio?from=test#loans", { phone: true, scale: 1 });
  await phone.send("Fetch.enable", { patterns: [{ urlPattern: "*metamask*" }] });
  const asked = new Promise((r) => {
    const off = chrome.on((m) => {
      if (m.sessionId === phone.sessionId && m.method === "Fetch.requestPaused") {
        off();
        phone.send("Fetch.failRequest", { requestId: m.params.requestId, errorReason: "Aborted" }).catch(() => {});
        r(m.params.request.url);
      }
    });
  });
  assert.equal(await evaluate(phone, `matchMedia('(pointer: coarse)').matches && typeof window.ethereum === 'undefined'`), true, "a phone with no wallet");
  await evaluate(phone, `document.querySelector('[data-wallet="connect"]').click()`);
  await wait(500);
  assert.deepEqual(JSON.parse(await evaluate(phone, `JSON.stringify([...document.querySelectorAll('.wp-n')].map((n) => n.textContent))`)), ["MetaMask", "Phantom"], "the picker offers MetaMask first");
  await evaluate(phone, `document.querySelector('[data-wallet-choice="io.metamask"]').click()`);
  const url = await Promise.race([asked, wait(8000).then(() => "nothing")]);
  assert.equal(url, `https://metamask.app.link/dapp/127.0.0.1:${PORT}/portfolio?from=test#loans`.replace(/#.*/, ""), "the request the browser makes (a fragment is never sent)");
  await phone.done();

  // desktop with no wallet: the download page, in a new tab
  const desk = await open(chrome, SITE + "/portfolio", { scale: 1, before: "window.__opened=[];window.open=function(u){window.__opened.push(String(u));return null};" });
  await evaluate(desk, `document.querySelector('[data-wallet="connect"]').click()`);
  await wait(500);
  await evaluate(desk, `document.querySelector('[data-wallet-choice="io.metamask"]').click()`);
  await wait(300);
  assert.deepEqual(JSON.parse(await evaluate(desk, `JSON.stringify(window.__opened)`)), ["https://metamask.io/download/"]);
  await desk.done();

  // a wallet in the browser: it is asked for an account and for Robinhood Chain, and its loans are read
  const provider = `window.__calls=[];window.ethereum={request:async function(a){window.__calls.push(a.method);if(a.method==='eth_requestAccounts'||a.method==='eth_accounts')return ['0x00000000000000000000000000000000000000a1'];if(a.method==='eth_chainId')return '0x1237';return null},on:function(){},removeListener:function(){}};`;
  const wallet = await open(chrome, SITE + "/portfolio", { scale: 1, before: provider });
  await evaluate(wallet, `document.querySelector('[data-wallet="connect"]').click()`);
  await wait(500);
  assert.deepEqual(JSON.parse(await evaluate(wallet, `JSON.stringify(window.__calls)`)), [], "opening the picker asks no wallet for anything");
  await evaluate(wallet, `document.querySelector('[data-wallet-choice="injected"]').click()`);
  await wait(1800);
  assert.deepEqual(JSON.parse(await evaluate(wallet, `JSON.stringify(window.__calls)`)), ["eth_requestAccounts", "eth_chainId"]);
  const text = await evaluate(wallet, `document.body.innerText`);
  assert.match(text, /0x0000\.\.\.00a1/i, "the connected address is shown");
  assert.match(text, /3,412\.35/, "the wallet's Morpho loan is read through the engine");
  await wallet.done();
});
