// A small Chrome DevTools Protocol driver: headless Chrome only, never a window on screen.
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
export const hasChrome = () => existsSync(CHROME);

export async function launch() {
  const dir = mkdtempSync(join(tmpdir(), "annum-cdp-"));
  // CDP_GPU=1 lets headless Chrome use the graphics card: the large 2x screenshots need it
  const gpu = process.env.CDP_GPU === "1" ? [] : ["--disable-gpu"];
  const proc = spawn(CHROME, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${dir}`, "--no-first-run", "--no-default-browser-check", ...gpu, "--mute-audio", "--hide-scrollbars", "about:blank"], { stdio: "ignore" });
  let port = 0;
  for (let i = 0; i < 200 && !port; i++) {
    await new Promise((r) => setTimeout(r, 50));
    const f = join(dir, "DevToolsActivePort");
    if (existsSync(f)) port = Number(readFileSync(f, "utf8").split("\n")[0]);
  }
  if (!port) throw new Error("chrome did not open its debugging port");
  const version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
  const ws = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0;
  const pending = new Map();
  const listeners = new Set();
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && pending.has(msg.id)) {
      const { res, rej } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) rej(new Error(msg.error.message));
      else res(msg.result);
    } else for (const l of listeners) l(msg);
  };
  const send = (method, params = {}, sessionId) =>
    new Promise((res, rej) => {
      const n = ++id;
      pending.set(n, { res, rej });
      ws.send(JSON.stringify({ id: n, method, params, sessionId }));
    });
  return {
    send,
    on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    async page() {
      const { targetId } = await send("Target.createTarget", { url: "about:blank" });
      const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
      const s = (m, p) => send(m, p, sessionId);
      await s("Page.enable");
      await s("Runtime.enable");
      await s("Log.enable");
      return { sessionId, targetId, send: s, close: () => send("Target.closeTarget", { targetId }) };
    },
    async close() {
      try { ws.close(); } catch {}
      proc.kill("SIGKILL");
      await new Promise((r) => setTimeout(r, 200));
      try { rmSync(dir, { recursive: true, force: true }); } catch {}
    },
  };
}

export const evaluate = async (page, expr) => {
  const r = await page.send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
};

const PHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";

/** Open a URL in a new page at a desktop (1440 x 900) or phone (390 x 844) size and wait for it to settle. */
export async function open(chrome, url, { phone = false, theme = "dark", scale = 2, before = "" } = {}) {
  const page = await chrome.page();
  const [width, height] = phone ? [390, 844] : [1440, 900];
  await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: scale, mobile: phone });
  if (phone) {
    await page.send("Emulation.setUserAgentOverride", { userAgent: PHONE_UA });
    await page.send("Emulation.setTouchEmulationEnabled", { enabled: true });
  }
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: `try{localStorage.setItem('annum-theme',${JSON.stringify(theme)})}catch(e){};${before}` });
  const logs = [];
  const off = chrome.on((m) => {
    if (m.sessionId !== page.sessionId) return;
    if (m.method === "Runtime.consoleAPICalled" && ["error", "warning"].includes(m.params.type)) logs.push(m.params.args.map((a) => a.value ?? a.description ?? "").join(" "));
    if (m.method === "Runtime.exceptionThrown") logs.push("exception: " + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
    if (m.method === "Log.entryAdded" && m.params.entry.level === "error") logs.push("log: " + m.params.entry.text + " " + (m.params.entry.url || ""));
  });
  const loaded = new Promise((r) => { const o = chrome.on((m) => { if (m.sessionId === page.sessionId && m.method === "Page.loadEventFired") { o(); r(); } }); });
  await page.send("Page.navigate", { url });
  await loaded;
  await new Promise((r) => setTimeout(r, 2600));
  return { ...page, logs, width, height, done: async () => { off(); await page.close(); } };
}
