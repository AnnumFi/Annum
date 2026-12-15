// Builds the site (unless SMOKE_SKIP_BUILD=1), serves it against the stub engine and checks the real HTML of every
// page: status codes, hostile paths, the words on the page, every link and anchor, the chrome, the share card, and
// (when Chrome is installed) a phone-sized pass, practice mode and the wallet button. Headless only.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { startStub, MARKET, MARKET_2, UNKNOWN_MARKET } from "./stub-engine.mjs";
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

const PAGES = ["/", "/markets", `/markets/${MARKET}`, "/lock", "/earn", "/caps", "/curve", "/orders", "/portfolio", "/liquidity", "/token", "/status", "/contracts", "/practice", "/legal/terms", "/legal/privacy", "/legal/risk", "/docs/sdk", "/docs/mcp", "/docs/api"];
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
  for (const id of ["floating", "lock", "earn", "caps", "underneath", "builders", "token"]) {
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
    for (const href of ["/markets", "/lock", "/earn", "/caps", "/curve", "/liquidity", "/practice"]) assert.ok(header.includes(`href="${href}"`), `${p}: the nav lacks ${href}`);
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
  for (const href of ["/orders", "/portfolio", "/token", "/status", "/contracts", "/legal/risk", "/legal/terms", "/legal/privacy"]) assert.ok(menu.includes(`href="${href}"`), `the menu and footer lack ${href}`);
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
  for (const [p, label] of [["/lock", "Lock this rate"], ["/earn", "Deposit at a fixed rate"], ["/caps", "Buy this cap"], ["/orders", "Place the order"], ["/liquidity", "Deposit into the vault"], ["/token", "Buy on Pons"]]) {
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
  for (const w of ["no accounts", "no tracking", "local storage"]) assert.ok(privacy.includes(w), `the privacy page lacks "${w}"`);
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
    const page = await open(chrome, SITE + p, { phone: true, scale: 1 });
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
      assert.equal(m.links, 18, `${p}: the menu lists every page`);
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
