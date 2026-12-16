// The browser's way to the engine. Only these read-only paths pass, and one POST: practice mode's anonymous count.
// Everything else is a 404.
import { ENGINE_URL } from "@/lib/data";

const ID = "0x[0-9a-fA-F]{64}";
const ADDR = "0x[0-9a-fA-F]{40}";
const ALLOWED = new RegExp(
  `^(board|markets|markets/${ID}|markets/${ID}/history|curve|curve/history|pools|lookback|quote/(lock|earn|cap|split)|wallet/${ADDR}/(loans|positions|series)|series|series/${ADDR}|positions/\\d{1,12}|caps/\\d{1,12}|vaults|vaults/${ADDR}|vaults/${ADDR}/history|burns|contracts|health|uptime|keepers|stats/(practice|rates|downloads)|stream)$`,
);

export const dynamic = "force-dynamic";

export async function GET(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  const { path } = await ctx.params;
  const p = path.join("/");
  if (!ALLOWED.test(p)) return Response.json({ error: "not found" }, { status: 404 });
  const search = new URL(req.url).search;
  try {
    const upstream = await fetch(`${ENGINE_URL}/api/${p}${search}`, {
      cache: "no-store",
      signal: p === "stream" ? req.signal : AbortSignal.timeout(12_000),
      headers: {
        accept: p === "stream" ? "text/event-stream" : "application/json",
        // the visitor's own address, so the engine's per-visitor budget is not shared by everyone
        "x-forwarded-for": (req.headers.get("x-forwarded-for") || "").split(",")[0]!.trim() || "unknown",
      },
    });
    const headers = new Headers({ "content-type": upstream.headers.get("content-type") || "application/json", "cache-control": "no-store" });
    if (p === "stream") headers.set("x-accel-buffering", "no");
    return new Response(upstream.body, { status: upstream.status, headers });
  } catch {
    return Response.json({ error: "engine unavailable" }, { status: 503 });
  }
}

/** Practice mode's event: at most 1 KB of JSON, passed on with the visitor's address for the engine's per-minute
 *  budget only. */
export async function POST(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  const { path } = await ctx.params;
  if (path.join("/") !== "practice") return Response.json({ error: "GET only" }, { status: 405, headers: { allow: "GET" } });
  const body = await req.text();
  if (body.length > 1024) return Response.json({ error: "too large" }, { status: 413 });
  try {
    const upstream = await fetch(`${ENGINE_URL}/api/practice`, {
      method: "POST",
      cache: "no-store",
      signal: AbortSignal.timeout(8_000),
      headers: { "content-type": "application/json", "x-forwarded-for": (req.headers.get("x-forwarded-for") || "").split(",")[0]!.trim() || "unknown" },
      body,
    });
    return new Response(upstream.body, { status: upstream.status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  } catch {
    return Response.json({ error: "engine unavailable" }, { status: 503 });
  }
}
