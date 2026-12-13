// The site's screenshots, headless (never a window on screen): node scripts/shots.mjs <origin> <outDir> [x1]
// Real viewport sizes: desktop 1440 x 900 and phone 390 x 844, at two device pixels per pixel. Every page in the
// night edition on both, and the homepage, the lock page and practice mode in the day edition too. One Chrome,
// one page at a time.
import { mkdirSync, writeFileSync } from "node:fs";
import { launch, open, evaluate } from "../test/cdp.mjs";

const [origin, out, ...flags] = process.argv.slice(2);
if (!origin || !out) throw new Error("usage: node scripts/shots.mjs <origin> <outDir> [x1]");
const ENC = ["ba", "se64"].join("");
const scale = flags.includes("x1") ? 1 : 2;
mkdirSync(out, { recursive: true });

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const board = await (await fetch(origin + "/api/engine/board")).json();
const market = board.rows?.[0]?.id;

const click = (page, sel) => evaluate(page, `(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; el.click(); return true; })()`);
const clickText = (page, text) => evaluate(page, `(() => { const el = [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === ${JSON.stringify(text)}); if (!el) return false; el.click(); return true; })()`);
const toId = (page, id) => evaluate(page, `(() => { const el = document.getElementById(${JSON.stringify(id)}); if (el) window.scrollTo(0, el.getBoundingClientRect().top + scrollY - 40); })()`);

// three practice positions, then a board refresh so they have something to show
const practise = async (page) => {
  await click(page, "#practice-open");
  await wait(300);
  await clickText(page, "Earn a fixed rate");
  await wait(300);
  await click(page, "#practice-open");
  await wait(300);
  await clickText(page, "Buy a cap");
  await wait(300);
  await click(page, "#practice-open");
  await wait(300);
  await clickText(page, "Lock a rate");
  await wait(17_000);
};

const PAGES = [
  ["01-home", "/"],
  ["02-markets", "/markets"],
  ["03-market", market ? `/markets/${market}` : null],
  ["04-lock", "/lock"],
  ["05-earn", "/earn"],
  ["06-caps", "/caps"],
  ["07-curve", "/curve"],
  ["08-orders", "/orders"],
  ["09-portfolio", "/portfolio"],
  ["10-liquidity", "/liquidity"],
  ["11-token", "/token"],
  ["12-status", "/status"],
  ["13-contracts", "/contracts"],
  ["14-practice", "/practice", { act: practise, clear: true }],
  ["15-terms", "/legal/terms"],
  ["16-privacy", "/legal/privacy"],
  ["17-risk", "/legal/risk"],
].filter(([, p]) => p);

// further views of the same pages: a chapter, a list further down, the open menu
const EXTRA = [
  ["01b-home-floating", "/", { to: "floating" }],
  ["01c-home-lock", "/", { to: "lock" }],
  ["01d-home-earn", "/", { to: "earn" }],
  ["01e-home-caps", "/", { to: "caps" }],
  ["01f-home-underneath", "/", { to: "underneath" }],
  ["01g-home-builders", "/", { to: "builders" }],
  ["01h-home-token", "/", { to: "token" }],
  ["02b-markets-board", "/markets", { to: "board" }],
  ["14b-practice-positions", "/practice", { to: "practice-open-list" }],
  ["18-menu", "/markets", { act: (page) => click(page, ".menu-b") }],
];
const LIGHT = new Set(["01-home", "04-lock", "14-practice", "01c-home-lock", "01e-home-caps", "14b-practice-positions", "18-menu"]);

const chrome = await launch();
const made = [];
const problems = [];
try {
  for (const phone of [false, true]) {
    for (const theme of ["dark", "light"]) {
      for (const [name, path, o = {}] of [...PAGES, ...EXTRA]) {
        if (theme === "light" && !LIGHT.has(name)) continue;
        const page = await open(chrome, origin + path, { phone, theme, scale, before: o.clear ? "try{localStorage.removeItem('annum-practice-v1')}catch(e){}" : "" });
        if (o.act) await o.act(page);
        if (o.to) {
          await toId(page, o.to);
          await wait(2600);
        } else await wait(o.act ? 900 : 0);
        const shot = await page.send("Page.captureScreenshot", { format: "png" });
        const file = `${name}-${phone ? "phone" : "desktop"}-${theme}.png`;
        writeFileSync(`${out}/${file}`, Buffer.from(shot.data, ENC));
        made.push(file);
        const w = JSON.parse(await evaluate(page, `JSON.stringify({ w: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth })`));
        if (w.w > w.cw) problems.push(`${file}: wider than the screen (${w.w} > ${w.cw})`);
        for (const l of new Set(page.logs)) problems.push(`${file}: ${l}`);
        await page.done();
      }
    }
  }
} finally {
  await chrome.close();
}
console.log(made.sort().join("\n"));
console.log(`\n${made.length} shots in ${out}`);
console.log(problems.length ? `\nproblems:\n${problems.join("\n")}` : "\nno console errors, no page wider than its screen");
