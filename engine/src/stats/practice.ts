// Practice mode, counted. The site's practice mode keeps every position in the visitor's own browser; when one opens
// or ends, the browser also sends one anonymous event here: its kind, market, term, a size range and how it ended,
// with a random reference the browser gave that position so the end can be matched to its opening. Nothing about the
// visitor is kept: no wallet, no internet address. Each address is counted in memory for one minute to hold back
// floods, and then forgotten.
import type { DB } from "../db.js";
import { TERM_DAYS } from "../api/params.js";

export const PRACTICE_KINDS = ["lock", "earn", "cap"] as const;
export const PRACTICE_ACTIONS = ["opened", "closed", "settled", "liquidated"] as const;
/** Size ranges of the practice notional, by their lower end in whole USDG. */
export const PRACTICE_SIZES = ["100", "1k", "10k", "100k", "1m"] as const;

export type PracticeKind = (typeof PRACTICE_KINDS)[number];
export type PracticeAction = (typeof PRACTICE_ACTIONS)[number];

export interface PracticeEvent {
  ref: string;
  action: PracticeAction;
  kind: PracticeKind;
  market: string;
  days: number;
  size: string;
}

const REF = /^[0-9a-f]{16,32}$/;
const ID = /^0x[0-9a-f]{64}$/;

/** Checks an event's fields; anything else in the body is ignored. Returns the event or the reason it was refused. */
export function parsePracticeEvent(body: unknown): PracticeEvent | string {
  if (!body || typeof body !== "object" || Array.isArray(body)) return "the body is a JSON object";
  const b = body as Record<string, unknown>;
  const ref = typeof b.ref === "string" ? b.ref.toLowerCase() : "";
  const market = typeof b.market === "string" ? b.market.toLowerCase() : "";
  if (!REF.test(ref)) return "ref is 16 to 32 hex characters";
  if (!PRACTICE_ACTIONS.includes(b.action as PracticeAction)) return "action is opened, closed, settled or liquidated";
  if (!PRACTICE_KINDS.includes(b.kind as PracticeKind)) return "kind is lock, earn or cap";
  if (!ID.test(market)) return "market is a Morpho market id";
  if (typeof b.days !== "number" || !TERM_DAYS.includes(b.days)) return "days is 7, 30, 90 or 180";
  if (!PRACTICE_SIZES.includes(b.size as (typeof PRACTICE_SIZES)[number])) return "size is 100, 1k, 10k, 100k or 1m";
  return { ref, action: b.action as PracticeAction, kind: b.kind as PracticeKind, market, days: b.days, size: b.size as string };
}

/** A per-address budget and an overall budget, both per minute, kept in memory only. */
export class PracticeLimiter {
  private per = new Map<string, { n: number; at: number }>();
  private all = { n: 0, at: 0 };
  constructor(readonly perAddress = 20, readonly overall = 300) {}

  allow(address: string, now = Date.now()): boolean {
    if (now - this.all.at > 60_000) this.all = { n: 0, at: now };
    if (this.all.n >= this.overall) return false;
    const key = address || "unknown";
    const b = this.per.get(key);
    if (!b || now - b.at > 60_000) {
      if (this.per.size > 50_000) this.per.clear();
      this.per.set(key, { n: 1, at: now });
    } else if (++b.n > this.perAddress) return false;
    this.all.n++;
    return true;
  }
}

/** Stores one event when it makes sense: an opening once per ref, an end only after its opening and only once, and a
 *  settlement only once the term is over. Returns whether it was kept. */
export function recordPracticeEvent(db: DB, e: PracticeEvent, knownMarket: (id: string) => boolean, now = Math.floor(Date.now() / 1000)): { kept: boolean; why?: string } {
  if (e.action === "opened") {
    if (!knownMarket(e.market)) return { kept: false, why: "not a market on the rate board" };
    const r = db.prepare("INSERT OR IGNORE INTO practice_events (ref, action, kind, market, days, size, at) VALUES (?, 'opened', ?, ?, ?, ?, ?)").run(e.ref, e.kind, e.market, e.days, e.size, now);
    return r.changes ? { kept: true } : { kept: false, why: "already counted" };
  }
  const opened = db.prepare("SELECT kind, market, days, size, at FROM practice_events WHERE ref = ? AND action = 'opened'").get(e.ref) as { kind: string; market: string; days: number; size: string; at: number } | undefined;
  if (!opened) return { kept: false, why: "no opening for this ref" };
  if (opened.kind !== e.kind || opened.market !== e.market || opened.days !== e.days) return { kept: false, why: "does not match its opening" };
  // the browser settles on the board's clock, which can run a little behind this one
  if (e.action === "settled" && now < opened.at + opened.days * 86_400 - 3_600) return { kept: false, why: "the term is not over" };
  const ended = db.prepare("SELECT 1 FROM practice_events WHERE ref = ? AND action != 'opened' LIMIT 1").get(e.ref);
  if (ended) return { kept: false, why: "already ended" };
  db.prepare("INSERT OR IGNORE INTO practice_events (ref, action, kind, market, days, size, at) VALUES (?,?,?,?,?,?,?)").run(e.ref, e.action, opened.kind, opened.market, opened.days, opened.size, now);
  return { kept: true };
}

const HOUR = 3_600;
const DAY = 86_400;

/** What the stats page shows: counts of practice trades opened, the open ones, the split by kind, term and size, and
 *  the last 24 hours and the last 30 days, oldest first. */
export function practiceStats(db: DB, now = Math.floor(Date.now() / 1000)) {
  const count = (since: number) => (db.prepare("SELECT COUNT(*) AS n FROM practice_events WHERE action = 'opened' AND at >= ?").get(since) as { n: number }).n;
  const today = Math.floor(now / DAY) * DAY;
  const open = (
    db
      .prepare("SELECT COUNT(*) AS n FROM practice_events o WHERE o.action = 'opened' AND o.at + o.days * 86400 > ? AND NOT EXISTS (SELECT 1 FROM practice_events e WHERE e.ref = o.ref AND e.action != 'opened')")
      .get(now) as { n: number }
  ).n;
  const group = (col: "kind" | "days" | "size" | "action", action?: string) =>
    Object.fromEntries((db.prepare(`SELECT ${col} AS k, COUNT(*) AS n FROM practice_events WHERE ${action ? "action = ?" : "action != 'opened'"} GROUP BY ${col}`).all(...(action ? [action] : [])) as { k: string | number; n: number }[]).map((r) => [String(r.k), r.n]));
  const byKind = group("kind", "opened");
  const byDays = group("days", "opened");
  const bySize = group("size", "opened");
  const ended = group("action");
  const markets = (db.prepare("SELECT market, days, COUNT(*) AS n FROM practice_events WHERE action = 'opened' GROUP BY market, days ORDER BY n DESC, market LIMIT 5").all() as { market: string; days: number; n: number }[]);

  const hourStart = Math.floor(now / HOUR) * HOUR - 23 * HOUR;
  const hours = new Map((db.prepare("SELECT (at / 3600) * 3600 AS h, COUNT(*) AS n FROM practice_events WHERE action = 'opened' AND at >= ? GROUP BY h").all(hourStart) as { h: number; n: number }[]).map((r) => [r.h, r.n]));
  const dayStart = today - 29 * DAY;
  const days = new Map((db.prepare("SELECT (at / 86400) * 86400 AS d, COUNT(*) AS n FROM practice_events WHERE action = 'opened' AND at >= ? GROUP BY d").all(dayStart) as { d: number; n: number }[]).map((r) => [r.d, r.n]));

  return {
    at: now,
    trades: { today: count(today), week: count(now - 7 * DAY), all: count(0) },
    open,
    ended: { closed: ended.closed ?? 0, settled: ended.settled ?? 0, liquidated: ended.liquidated ?? 0 },
    byKind: Object.fromEntries(PRACTICE_KINDS.map((k) => [k, byKind[k] ?? 0])),
    byTerm: TERM_DAYS.map((d) => ({ days: d, trades: byDays[String(d)] ?? 0 })),
    bySize: Object.fromEntries(PRACTICE_SIZES.map((s) => [s, bySize[s] ?? 0])),
    popular: markets.map((m) => ({ market: m.market, days: m.days, trades: m.n })),
    hourly: Array.from({ length: 24 }, (_, i) => ({ ts: hourStart + i * HOUR, trades: hours.get(hourStart + i * HOUR) ?? 0 })),
    daily: Array.from({ length: 30 }, (_, i) => ({ ts: dayStart + i * DAY, trades: days.get(dayStart + i * DAY) ?? 0 })),
  };
}
