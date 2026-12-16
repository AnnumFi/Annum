// The engine's public JSON API and its event stream. Read only and GET only, open to any origin (the SDK and the MCP
// server call it too), with a per-address request budget. Every handler answers from memory or SQLite; nothing here
// waits on the chain. The one exception is the practice counter: a small JSON POST the site's practice mode sends,
// with its own budget (stats/practice.ts).
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";

export type Handler = (req: IncomingMessage, url: URL, m: RegExpMatchArray) => unknown | Promise<unknown>;
/** A POST route: its parsed JSON body and the visitor's address (never stored by the server). */
export type PostHandler = (body: unknown, ip: string) => unknown | Promise<unknown>;

export interface ApiOptions {
  routes: [RegExp, Handler][];
  posts?: [RegExp, PostHandler][];
  rateLimit?: { perMinute: number };
}

/** POST bodies are small: anything over this is refused without being read further. */
export const MAX_BODY = 1024;

function readBody(req: IncomingMessage): Promise<string | null> {
  return new Promise((resolve) => {
    let size = 0;
    const parts: Buffer[] = [];
    // past the limit the rest is read and dropped, so the answer still reaches the sender
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) resolve(null);
      else parts.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(parts).toString("utf8")));
    req.on("error", () => resolve(null));
  });
}

export class Stream {
  private clients = new Set<ServerResponse>();
  private beat: NodeJS.Timeout;
  constructor() {
    this.beat = setInterval(() => {
      for (const c of this.clients) c.write(": beat\n\n");
    }, 25_000);
    this.beat.unref();
  }
  add(res: ServerResponse) {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive", "access-control-allow-origin": "*", "x-accel-buffering": "no" });
    res.write(": open\n\n");
    this.clients.add(res);
    res.on("close", () => this.clients.delete(res));
  }
  send(event: string, data: unknown) {
    const msg = `event: ${event}\ndata: ${JSON.stringify(data, (_k, v) => (typeof v === "bigint" ? v.toString() : v))}\n\n`;
    // the default "message" stream too, so a plain EventSource.onmessage sees every update
    const plain = `data: ${JSON.stringify({ event, ...((data as object) ?? {}) }, (_k, v) => (typeof v === "bigint" ? v.toString() : v))}\n\n`;
    for (const c of this.clients) {
      c.write(msg);
      c.write(plain);
    }
  }
  get size() {
    return this.clients.size;
  }
  close() {
    clearInterval(this.beat);
    for (const c of this.clients) c.end();
  }
}

export function startApi(port: number, host: string, opts: ApiOptions, stream: Stream): Promise<Server> {
  const budget = new Map<string, { n: number; at: number }>();
  const per = opts.rateLimit?.perMinute ?? 600;
  const server = createServer(async (req, res) => {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", "access-control-allow-origin": "*" });
      res.end(JSON.stringify(body, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));
    };
    if (req.method === "OPTIONS") {
      res.writeHead(204, { "access-control-allow-origin": "*", "access-control-allow-methods": "GET", "access-control-max-age": "86400" });
      return res.end();
    }
    // The engine is reached through the site: the site passes each visitor's address on, so the budget is per
    // visitor. A request with no forwarded address is the site's own server rendering a page, and is not counted.
    const fwd = req.headers["x-forwarded-for"];
    const ip = fwd ? String(fwd).split(",")[0]!.trim() : "";
    if (req.method === "POST") {
      const path = (req.url || "/").split("?")[0]!;
      const route = (opts.posts ?? []).find(([re]) => re.test(path));
      if (!route) return send(405, { error: "GET only" });
      if (!/^application\/json\b/i.test(String(req.headers["content-type"] || ""))) return send(415, { error: "send JSON" });
      const text = await readBody(req);
      if (text === null) return send(413, { error: "too large" });
      let body: unknown;
      try {
        body = JSON.parse(text);
      } catch {
        return send(400, { error: "not JSON" });
      }
      try {
        return send(200, await route[1](body, ip));
      } catch (e) {
        const status = (e as { status?: unknown })?.status;
        if (typeof status === "number" && status >= 400 && status < 500) return send(status, { error: (e as Error).message });
        return send(500, { error: "engine error" });
      }
    }
    if (req.method !== "GET") return send(405, { error: "GET only" });
    const now = Date.now();
    const b = ip ? budget.get(ip) : undefined;
    if (ip && (!b || now - b.at > 60_000)) budget.set(ip, { n: 1, at: now });
    else if (ip && b && ++b.n > per) return send(429, { error: "slow down" });
    if (budget.size > 50_000) budget.clear();

    let url: URL;
    try {
      url = new URL(req.url || "/", "http://engine");
    } catch {
      return send(400, { error: "bad request" });
    }
    if (url.pathname === "/api/stream") return stream.add(res);
    for (const [re, h] of opts.routes) {
      const m = url.pathname.match(re);
      if (!m) continue;
      try {
        const out = await h(req, url, m);
        if (out === undefined) return send(404, { error: "not found" });
        return send(200, out);
      } catch (e) {
        const status = (e as { status?: unknown })?.status;
        if (typeof status === "number" && status >= 400 && status < 500) return send(status, { error: (e as Error).message });
        return send(500, { error: "engine error", detail: String((e as Error).message).slice(0, 200) });
      }
    }
    send(404, { error: "not found" });
  });
  return new Promise((r) => server.listen(port, host, () => r(server)));
}
