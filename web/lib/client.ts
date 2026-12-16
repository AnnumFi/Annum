"use client";
// Browser-side reads through the site's own /api/engine proxy, and the SDK pointed at it for building unsigned
// transactions. Nothing here is imported by server components.
import { useEffect, useState } from "react";
import { Annum } from "annum-sdk";

export async function engine<T>(path: string): Promise<T> {
  const r = await fetch("/api/engine" + path, { cache: "no-store", signal: AbortSignal.timeout(12_000) });
  if (!r.ok) throw new Error(String(r.status));
  return (await r.json()) as T;
}

let sdk: Annum | null = null;
/** The node the SDK reads allowances and loans from in the browser: Robinhood Chain's public node, or the local fork a
 *  local setup names at build time (NEXT_PUBLIC_RPC_URL). */
const RPC_URL = process.env.NEXT_PUBLIC_RPC_URL || undefined;

/** The SDK on the site's proxy. It only reads and prepares; the visitor's wallet signs and sends. */
export function annum(): Annum {
  if (!sdk) sdk = new Annum({ engineUrl: window.location.origin + "/api/engine", rpcUrl: RPC_URL });
  return sdk;
}

export interface Read<T> {
  data: T | null;
  /** the path this data answers (so a stale answer is never shown against new inputs) */
  path: string | null;
  failed: boolean;
}

/** One engine read that follows its path: debounced, refreshed every `everyMs`, the last answer kept on a miss. */
export function useEngine<T>(path: string | null, everyMs = 30_000): Read<T> & { loading: boolean } {
  const [v, setV] = useState<Read<T>>({ data: null, path: null, failed: false });
  useEffect(() => {
    if (!path) return;
    let alive = true;
    const pull = () =>
      engine<T>(path)
        .then((data) => {
          if (alive) setV({ data, path, failed: false });
        })
        .catch(() => {
          if (alive) setV((o) => (o.path === path ? { ...o, failed: true } : { data: null, path, failed: true }));
        });
    const first = setTimeout(pull, 220);
    const t = setInterval(pull, everyMs);
    return () => {
      alive = false;
      clearTimeout(first);
      clearInterval(t);
    };
  }, [path, everyMs]);
  const current = path !== null && v.path === path;
  return { data: current ? v.data : null, path: v.path, failed: current && v.failed, loading: path !== null && !current };
}

/** A little past a quoted rate, so a transaction still goes through if the rate moves a touch: 1% of the rate plus
 *  0.1 point. `up` for the most a payer pays, down for the least a receiver gets. */
export function slip(rate: bigint, up: boolean): bigint {
  const tol = rate / 100n + 10n ** 15n;
  if (up) return rate + tol;
  return rate > tol ? rate - tol : 0n;
}
