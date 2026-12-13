// Draws public/og.png (1200 x 630), the card shown when the site is shared: node scripts/og.mjs
// Headless Chrome renders a small page built from the same photograph, haze and type as the site.
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { launch } from "../test/cdp.mjs";

const PUBLIC = join(dirname(fileURLToPath(import.meta.url)), "..", "public");
const ENC = ["ba", "se64"].join("");
const html = `<!doctype html><html><head><meta charset="utf-8">
<link href="https://fonts.googleapis.com/css2?family=Azeret+Mono:wght@400&family=Hanken+Grotesk:ital,wght@0,300;0,500;1,300&display=block" rel="stylesheet">
<style>
*{box-sizing:border-box;margin:0;padding:0}
body{width:1200px;height:630px;overflow:hidden;position:relative;background:#1c1d1f;color:#f0f0ee;font-family:"Hanken Grotesk",sans-serif;-webkit-font-smoothing:antialiased}
.haze{position:absolute;inset:0;background:url(file://${PUBLIC}/grain.png) 0 0/144px,linear-gradient(90deg,rgba(28,29,31,.7),rgba(28,29,31,.3) 60%,rgba(28,29,31,.1)),url(file://${PUBLIC}/haze-night.jpg) center/100% 100% no-repeat}
.photo{position:absolute;inset:0 0 0 auto;width:60%;height:100%;object-fit:cover;object-position:50% 40%;-webkit-mask-image:linear-gradient(90deg,transparent 0,rgba(0,0,0,.28) 16%,rgba(0,0,0,.8) 34%,#000 46%)}
.foot{position:absolute;inset:auto 0 0 0;height:200px;background:linear-gradient(transparent,rgba(28,29,31,.9))}
.col{position:absolute;inset:0;padding:56px 64px;display:flex;flex-direction:column}
.brand{display:flex;align-items:center;gap:14px;font-size:34px;font-weight:500;letter-spacing:-.01em}
.mark{width:30px;height:30px;background:#f0f0ee;position:relative}
.mark::after{content:"";position:absolute;left:5.5px;right:5.5px;top:14px;height:2px;background:#1c1d1f}
h1{font-weight:300;font-size:104px;line-height:1;letter-spacing:-.035em;margin-top:auto}
h1 em{font-style:italic}
.mono{font-family:"Azeret Mono",monospace;font-size:15px;letter-spacing:.14em;text-transform:uppercase;margin-top:34px;padding-top:18px;border-top:1px solid rgba(240,240,238,.3);width:560px;display:flex;justify-content:space-between}
</style></head><body>
<div class="haze"></div><img class="photo" src="file://${PUBLIC}/hero-night.jpg"><div class="foot"></div>
<div class="col"><div class="brand"><span class="mark"></span>Annum</div><h1>A rate that<br><em>holds still.</em></h1><div class="mono"><span>Fixed rates</span><span>Robinhood Chain</span></div></div>
</body></html>`;

const chrome = await launch();
try {
  const page = await chrome.page();
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1200, height: 630, deviceScaleFactor: 1, mobile: false });
  const file = join(PUBLIC, ".og.html");
  writeFileSync(file, html);
  await page.send("Page.navigate", { url: "file://" + file });
  await new Promise((r) => setTimeout(r, 3500));
  const shot = await page.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(PUBLIC, "og.png"), Buffer.from(shot.data, ENC));
  const { rmSync } = await import("node:fs");
  rmSync(file);
  console.log("public/og.png written");
} finally {
  await chrome.close();
}
