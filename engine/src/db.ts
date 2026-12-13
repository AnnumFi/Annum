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
