// One screenshot of one URL, headless: node scripts/shot.mjs <url> <out.png> [phone] [light] [scrollY] [full]
import { writeFileSync } from "node:fs";
import { launch, open, evaluate } from "../test/cdp.mjs";

const [url, out, ...flags] = process.argv.slice(2);
const ENC = ["ba", "se64"].join(""); // how Chrome hands the picture over
const chrome = await launch();
try {
  const page = await open(chrome, url, { phone: flags.includes("phone"), theme: flags.includes("light") ? "light" : "dark", scale: flags.includes("x1") ? 1 : 2 });
  const y = Number(flags.find((f) => /^\d+$/.test(f)) || 0);
  if (y) {
    await evaluate(page, `window.scrollTo(0, ${y})`);
    await new Promise((r) => setTimeout(r, 1800));
  }
  const full = flags.includes("full");
  if (full) await evaluate(page, `document.querySelectorAll('.rv,.ch-top,.wipe,.ch,.caps').forEach(e=>e.classList.add('in'))`);
  if (full) await new Promise((r) => setTimeout(r, 2800));
  const shot = await page.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: full });
  writeFileSync(out, Buffer.from(shot.data, ENC));
  const info = await evaluate(page, `JSON.stringify({w: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, h: document.documentElement.scrollHeight})`);
  console.log(out, info, page.logs.length ? "\nconsole:\n" + page.logs.join("\n") : "");
  await page.done();
} finally {
  await chrome.close();
}
