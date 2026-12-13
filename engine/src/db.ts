// SQLite through better-sqlite3. Exact amounts are TEXT (decimal strings of raw units) and are only ever summed as
// BigInt in code. Addresses and ids are stored lowercase.
import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

export type DB = Database.Database;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS blocks (number INTEGER PRIMARY KEY, ts INTEGER NOT NULL);
-- every Morpho market that lends USDG, from Morpho's CreateMarket events
CREATE TABLE IF NOT EXISTS markets (
  id TEXT PRIMARY KEY, loan_token TEXT NOT NULL, collateral_token TEXT NOT NULL, oracle TEXT NOT NULL, irm TEXT NOT NULL,
  lltv TEXT NOT NULL, created_block INTEGER NOT NULL, created_tx TEXT NOT NULL,
  collateral_symbol TEXT, collateral_name TEXT, collateral_decimals INTEGER
);
-- Morpho's totals of every USDG market as replayed from its events, at the block of the last event applied
CREATE TABLE IF NOT EXISTS market_state (
  id TEXT PRIMARY KEY, tsa TEXT NOT NULL, tss TEXT NOT NULL, tba TEXT NOT NULL, tbs TEXT NOT NULL, fee TEXT NOT NULL,
  last_block INTEGER NOT NULL, last_ts INTEGER NOT NULL, rate TEXT NOT NULL, events INTEGER NOT NULL
);
-- one row per AccrueInterest of a USDG market: the rate Morpho charged since its previous update (per second, WAD),
-- the interest, and both indices and totals right after it. ts is exact when the block's time was read, otherwise
-- interpolated between two blocks whose times were read (ts_exact = 0).
CREATE TABLE IF NOT EXISTS accruals (
  market TEXT NOT NULL, block INTEGER NOT NULL, log_index INTEGER NOT NULL, ts INTEGER NOT NULL, ts_exact INTEGER NOT NULL,
  rate TEXT NOT NULL, interest TEXT NOT NULL, borrow_index TEXT NOT NULL, supply_index TEXT NOT NULL,
  tba TEXT NOT NULL, tsa TEXT NOT NULL, PRIMARY KEY (market, block, log_index)
);
CREATE INDEX IF NOT EXISTS accruals_market_ts ON accruals (market, ts);
-- the last state of each market in each hour (unix hour start), for charts and lookbacks
CREATE TABLE IF NOT EXISTS hourly (
  market TEXT NOT NULL, hour INTEGER NOT NULL, ts INTEGER NOT NULL, borrow_index TEXT NOT NULL, supply_index TEXT NOT NULL,
  rate TEXT NOT NULL, tba TEXT NOT NULL, tsa TEXT NOT NULL, fee TEXT NOT NULL, PRIMARY KEY (market, hour)
);
`;

export function openDb(path: string): DB {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path);
  db.pragma("journal_mode = WAL");
  db.pragma("synchronous = NORMAL");
  db.pragma("busy_timeout = 5000");
  db.exec(SCHEMA);
  return db;
}

export function getMeta(db: DB, key: string): string | null {
  const r = db.prepare("SELECT value FROM meta WHERE key = ?").get(key) as { value: string } | undefined;
  return r ? r.value : null;
}

export function setMeta(db: DB, key: string, value: string): void {
  db.prepare("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
}

/** Sum of a TEXT column of raw integers, exactly. */
export function sumText(values: (string | null | undefined)[]): bigint {
  let s = 0n;
  for (const v of values) if (v) s += BigInt(v);
  return s;
}
