// Opens every page in headless Chrome and prints what the console says: node scripts/console.mjs <origin>
// Run against `npx next dev` to catch hydration warnings, which only the development build reports.
import { launch, open, evaluate } from "../test/cdp.mjs";

const origin = process.argv[2];
if (!origin) throw new Error("usage: node scripts/console.mjs <origin>");
const board = await (await fetch(origin + "/api/engine/board")).json();
const market = board.rows?.[0]?.id;
const PAGES = ["/", "/markets", market ? `/markets/${market}` : null, "/lock", "/earn", "/caps", "/curve", "/orders", "/portfolio", "/liquidity", "/token", "/status", "/contracts", "/practice", "/legal/terms", "/legal/privacy", "/legal/risk"].filter(Boolean);
const chrome = await launch();
let bad = 0;
try {
  for (const phone of [false, true]) {
    for (const p of PAGES) {
      const page = await open(chrome, origin + p, { phone, scale: 1 });
      await evaluate(page, `window.scrollTo(0, document.documentElement.scrollHeight)`);
      await new Promise((r) => setTimeout(r, 700));
      const logs = [...new Set(page.logs)];
      bad += logs.length;
      console.log(`${phone ? "phone  " : "desktop"} ${p.padEnd(24).slice(0, 24)} ${logs.length ? "\n  " + logs.join("\n  ").slice(0, 1500) : "clean"}`);
      await page.done();
    }
  }
} finally {
  await chrome.close();
}
console.log(bad ? `\n${bad} console messages` : "\nno console warnings or errors on any page");
process.exit(bad ? 1 : 0);
