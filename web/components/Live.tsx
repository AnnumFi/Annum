"use client";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { EMPTY_BOARD, type Board, type BoardRow } from "@/lib/types";

interface LiveValue {
  board: Board;
  /** Annum's contracts are deployed (the engine says so) */
  deployed: boolean;
  /** ms when the last good answer arrived (0: never) */
  freshAt: number;
  misses: number;
}

const Ctx = createContext<LiveValue>({ board: EMPTY_BOARD, deployed: false, freshAt: 0, misses: 0 });
export const useLive = () => useContext(Ctx);

/** The largest market on the board: the one the homepage figures are read from. */
export const useTop = (): BoardRow | null => useLive().board.rows[0] ?? null;

type StreamRow = Pick<BoardRow, "id" | "borrowApr" | "supplyApr" | "avgBorrowApr" | "utilization">;

/** Holds the rate board on the client: the server's first read, then a 30 s poll, and every board event from the
 *  engine's stream folded in as it arrives. */
export function Live({ initial, deployed, children }: { initial: Board; deployed: boolean; children: ReactNode }) {
  const [v, setV] = useState<LiveValue>({ board: initial, deployed, freshAt: (initial.at ?? 0) * 1000, misses: 0 });
  const busy = useRef(false);
  const count = useRef(initial.rows.length);

  useEffect(() => {
    let alive = true;
    const pull = async () => {
      if (busy.current) return;
      busy.current = true;
      try {
        const r = await fetch("/api/engine/board", { cache: "no-store", signal: AbortSignal.timeout(12_000) });
        if (!r.ok) throw new Error(String(r.status));
        const b = (await r.json()) as Board;
        if (b && Array.isArray(b.rows)) count.current = b.rows.length;
        if (alive && b && b.at && Array.isArray(b.rows)) setV((o) => ({ ...o, board: b, freshAt: Date.now(), misses: 0 }));
        else if (alive) setV((o) => ({ ...o, misses: o.misses + 1 }));
      } catch {
        if (alive) setV((o) => ({ ...o, misses: o.misses + 1 }));
      } finally {
        busy.current = false;
      }
    };
    const t = setInterval(pull, 30_000);
    let es: EventSource | null = null;
    try {
      es = new EventSource("/api/engine/stream");
      es.addEventListener("board", (e) => {
        try {
          const d = JSON.parse((e as MessageEvent).data) as { at: number; block: string; rows: StreamRow[] };
          if (!d || !Array.isArray(d.rows)) return;
          const by = new Map(d.rows.map((r) => [r.id, r]));
          setV((o) => ({
            ...o,
            freshAt: Date.now(),
            misses: 0,
            board: { ...o.board, at: d.at, block: d.block, rows: o.board.rows.map((r) => ({ ...r, ...(by.get(r.id) ?? {}) })) },
          }));
          // a market joined or left the board since the last full read
          if (d.rows.length !== count.current) void pull();
        } catch {}
      });
    } catch {}
    return () => {
      alive = false;
      clearInterval(t);
      es?.close();
    };
  }, []);

  return <Ctx.Provider value={v}>{children}</Ctx.Provider>;
}
