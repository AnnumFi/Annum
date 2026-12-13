// Review shots, headless: node scripts/tour.mjs <origin> <outDir> <path> [phone] [light] [x2] [max=N]
// Scrolls one page a viewport at a time and saves a picture of each stop. Prints the page's width check and console.
import { writeFileSync } from "node:fs";
import { launch, open, evaluate } from "../test/cdp.mjs";

const [origin, out, path, ...flags] = process.argv.slice(2);
const ENC = ["ba", "se64"].join("");
const phone = flags.includes("phone");
const max = Number((flags.find((f) => f.startsWith("max=")) || "max=40").slice(4));
const chrome = await launch();
try {
  const page = await open(chrome, origin + path, { phone, theme: flags.includes("light") ? "light" : "dark", scale: flags.includes("x2") ? 2 : 1 });
  const info = JSON.parse(await evaluate(page, `JSON.stringify({w: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, h: document.documentElement.scrollHeight, vh: innerHeight})`));
  const name = (path.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "") || "home").slice(0, 24) + (phone ? "-p" : "-d") + (flags.includes("light") ? "-l" : "");
  let n = 0;
  for (let y = 0; y < info.h && n < max; y += Math.round(info.vh * 0.92)) {
    await evaluate(page, `window.scrollTo(0, ${y})`);
    await new Promise((r) => setTimeout(r, y ? 1500 : 300));
    const shot = await page.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(`${out}/${name}-${String(n++).padStart(2, "0")}.png`, Buffer.from(shot.data, ENC));
  }
  console.log(name, JSON.stringify(info), info.w > info.cw ? "HORIZONTAL SCROLL" : "fits", n, "shots", page.logs.length ? "\nconsole:\n" + [...new Set(page.logs)].join("\n") : "");
  await page.done();
} finally {
  await chrome.close();
}
