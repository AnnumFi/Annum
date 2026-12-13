// The site's screenshots, headless (never a window on screen):
//   node scripts/shots.mjs <origin> <outDir> [x1] [resume] [only=01-home,04-lock]   (only: retake just those views)
// Real viewport sizes: desktop 1440 x 900 and phone 390 x 844, at two device pixels per pixel. Every page in the
// night edition on both, and the homepage, the lock page and practice mode in the day edition too. One Chrome,
// one page at a time.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { launch, open, evaluate } from "../test/cdp.mjs";

const [origin, out, ...flags] = process.argv.slice(2);
if (!origin || !out) throw new Error("usage: node scripts/shots.mjs <origin> <outDir> [x1]");
const ENC = ["ba", "se64"].join("");
const scale = flags.includes("x1") ? 1 : 2;
const only = flags.find((f) => f.startsWith("only="))?.slice(5).split(",") ?? null;
mkdirSync(out, { recursive: true });

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const board = await (await fetch(origin + "/api/engine/board")).json();
const market = board.rows?.[0]?.id;

const click = (page, sel) => evaluate(page, `(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; el.click(); return true; })()`);
const clickText = (page, text) => evaluate(page, `(() => { const el = [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === ${JSON.stringify(text)}); if (!el) return false; el.click(); return true; })()`);
const toId = (page, id, above = 40) => evaluate(page, `(() => { const el = document.getElementById(${JSON.stringify(id)}); if (el) window.scrollTo(0, el.getBoundingClientRect().top + scrollY - ${above}); })()`);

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
  ["01i-home-terms", "/", { to: "past-terms", above: 240 }],
  ["02b-markets-board", "/markets", { to: "board" }],
  ["14b-practice-positions", "/practice", { act: practise, clear: true, to: "practice-open-list" }],
  ["18-menu", "/markets", { act: (page) => click(page, ".menu-b") }],
];
const LIGHT = new Set(["01-home", "04-lock", "14-practice", "01c-home-lock", "01e-home-caps", "14b-practice-positions", "18-menu"]);

let chrome = await launch();
const made = [];
const plain = [];
const single = [];
const problems = [];
try {
  for (const phone of [false, true]) {
    for (const theme of ["dark", "light"]) {
      for (const [name, path, o = {}] of [...PAGES, ...EXTRA]) {
        if (theme === "light" && !LIGHT.has(name)) continue;
        if (only && !only.includes(name)) continue;
        const file = `${name}-${phone ? "phone" : "desktop"}-${theme}.png`;
        if (flags.includes("resume") && existsSync(`${out}/${file}`)) {
          made.push(file);
          continue;
        }
        // Headless Chrome cannot always composite the homepage's tiled film grain over its photographs at two device
        // pixels per pixel: the capture never returns (a real browser is unaffected). A view that does not come back
        // is taken again with the grain tile left out, in a fresh Chrome, and listed at the end.
        const clear = o.clear ? "try{localStorage.removeItem('annum-practice-v1')}catch(e){}" : "";
        const noGrain = `document.addEventListener('DOMContentLoaded',function(){var s=document.createElement('style');s.textContent=':root,.hero,.ch,.caps{--grain:none!important}';document.head.appendChild(s)});`;
        const take = async (extra, dpr = scale) => {
          const page = await open(chrome, origin + path, { phone, theme, scale: dpr, before: clear + extra });
          if (o.act) await o.act(page);
          if (o.to) {
            await toId(page, o.to, o.above);
            await wait(2600);
          } else await wait(o.act ? 900 : 0);
          const shot = await Promise.race([page.send("Page.captureScreenshot", { format: "png" }), wait(20_000).then(() => null)]);
          if (!shot) return null;
          const w = JSON.parse(await evaluate(page, `JSON.stringify({ w: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth })`));
          if (w.w > w.cw) problems.push(`${file}: wider than the screen (${w.w} > ${w.cw})`);
          for (const l of new Set(page.logs)) problems.push(`${file}: ${l}`);
          await page.done();
          return shot;
        };
        let shot = await take("");
        if (!shot) {
          await chrome.close();
          chrome = await launch();
          shot = await take(noGrain);
          if (shot) plain.push(file);
          else {
            // last resort: the page exactly as it is, at one device pixel per pixel
            await chrome.close();
            chrome = await launch();
            shot = await take("", 1);
            if (!shot) throw new Error(`${file}: the capture did not return`);
            single.push(file);
          }
        }
        writeFileSync(`${out}/${file}`, Buffer.from(shot.data, ENC));
        made.push(file);
      }
    }
  }
} finally {
  await chrome.close();
}
console.log(made.sort().join("\n"));
console.log(`\n${made.length} shots in ${out}`);
if (single.length) console.log(`\ntaken at one device pixel per pixel (the 2x capture stalls in headless Chrome):\n${single.join("\n")}`);
if (plain.length) console.log(`\ntaken without the film grain tile (headless capture stalls with it):\n${plain.join("\n")}`);
console.log(problems.length ? `\nproblems:\n${problems.join("\n")}` : "\nno console errors, no page wider than its screen");
