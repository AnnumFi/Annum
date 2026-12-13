// Wires the engine together: market discovery, the rate history, the live board, keepers and the API. `main.ts`
// starts it; tests start it against a model of the chain.
import type { Server } from "node:http";
import type { PublicClient } from "viem";
import { makeClient, rawGetLogs, describeRpcError } from "./chain/client.js";
import { loadConfig, type Config } from "./config.js";
import { openDb, type DB } from "./db.js";
import { startApi, Stream, type Handler } from "./api/server.js";
import { discoverMarkets, knownMarkets, marketById, readStates, type MarketSize } from "./morpho/discover.js";
import { RateHistory, historyOf } from "./morpho/history.js";
import { RateBoard } from "./board.js";
import { readLoans, type MarketParams } from "annum-sdk";
import { AnnumReader } from "./annum/reader.js";
import { lockQuote, capQuote, earnQuote } from "./annum/quotes.js";
import { marketParam, walletParam, amountParam, termParam, rateParam } from "./api/params.js";

export interface Keeper {
  name: string;
  everyMs: number;
  on: boolean;
  run(): Promise<{ detail: string; tx?: string } | null>;
}

/** An error a handler throws to answer 4xx. */
export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const ID = "(0x[0-9a-fA-F]{64})";
const json = (v: unknown) => JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x)));

export class Engine {
  cfg: Config;
  db: DB;
  client: PublicClient;
  stream = new Stream();
  history: RateHistory;
  board: RateBoard;
  sizes: MarketSize[] = [];
  keepers: Keeper[] = [];
  extraRoutes: [RegExp, Handler][] = [];
  server: Server | null = null;
  startedAt = Math.floor(Date.now() / 1000);
  lastBoardAt: number | null = null;
  lastError: string | null = null;
  private timers: NodeJS.Timeout[] = [];
  private stopped = false;
  private busy = new Set<string>();

  constructor(opts: { cfg?: Config; client?: PublicClient; db?: DB; getLogs?: RateHistory["d"]["getLogs"] } = {}) {
    this.cfg = opts.cfg ?? loadConfig();
    this.db = opts.db ?? openDb(this.cfg.dbPath);
    this.client = opts.client ?? makeClient();
    const getLogs = opts.getLogs ?? ((a) => rawGetLogs(this.client, a));
    this.history = new RateHistory({ db: this.db, client: this.client, getLogs });
    this.board = new RateBoard(this.db, this.client, { minSupply: this.cfg.historyMinSupply });
    this.getLogs = getLogs;
    this.reader = new AnnumReader(this.client, this.cfg.contracts);
  }

  getLogs: RateHistory["d"]["getLogs"];
  reader!: AnnumReader;
  private loanCache = new Map<string, { at: number; body: unknown }>();

  paramsOf(id: string): MarketParams | null {
    const m = marketById(this.db, id);
    return m ? { loanToken: m.loanToken, collateralToken: m.collateralToken, oracle: m.oracle, irm: m.irm, lltv: m.lltv } : null;
  }

  /** A wallet's loans on every market on the board, kept for 15 seconds. */
  async walletLoans(wallet: `0x${string}`) {
    const hit = this.loanCache.get(wallet);
    if (hit && Date.now() - hit.at < 15_000) return hit.body;
    const ms = this.board.tracked.map((m) => ({ id: m.id, params: this.paramsOf(m.id)! }));
    const loans = await readLoans(this.client, wallet, ms);
    const body = json({ wallet, loans: loans.map((l) => ({ ...l, collateralSymbol: marketById(this.db, l.market)?.collateralSymbol ?? null })) });
    if (this.loanCache.size > 5_000) this.loanCache.clear();
    this.loanCache.set(wallet, { at: Date.now(), body });
    return body;
  }

  /** Finds new USDG markets and re-reads every market's size. */
  async discoverOnce() {
    await discoverMarkets({ db: this.db, client: this.client, getLogs: this.getLogs });
    this.sizes = await readStates({ client: this.client }, knownMarkets(this.db));
    await this.board.retrack();
  }

  async boardOnce() {
    const b = await this.board.refresh();
    this.lastBoardAt = Math.floor(Date.now() / 1000);
    this.stream.send("board", { at: b.at, block: b.block, rows: b.rows.map((r) => ({ id: r.id, borrowApr: r.borrowApr, supplyApr: r.supplyApr, avgBorrowApr: r.avgBorrowApr, utilization: r.utilization })) });
    return b;
  }

  async historyOnce(maxSteps = 20) {
    return this.history.step(maxSteps);
  }

  health() {
    const now = Math.floor(Date.now() / 1000);
    const boardOk = this.lastBoardAt !== null && now - this.lastBoardAt < 120;
    const behind = this.history.behind();
    return {
      ok: boardOk && !this.lastError,
      engine: { startedAt: this.startedAt, version: this.cfg.version, lastBoardAt: this.lastBoardAt, lastError: this.lastError },
      history: { throughBlock: this.history.cursor().toString(), chainHead: this.history.head?.toString() ?? null, behindBlocks: behind > 0n ? behind.toString() : "0", caughtUp: behind <= 0n, lastError: this.history.lastError },
      markets: { usdg: this.sizes.length, live: this.sizes.filter((s) => s.live).length, tracked: this.board.tracked.length },
      keepers: this.keepers.map((k) => ({ name: k.name, on: k.on })),
      stream: { clients: this.stream.size },
    };
  }

  marketJson(s: MarketSize) {
    return json({
      id: s.id,
      loanToken: s.loanToken,
      collateral: { token: s.collateralToken, symbol: s.collateralSymbol, name: s.collateralName, decimals: s.collateralDecimals },
      oracle: s.oracle,
      irm: s.irm,
      lltv: s.lltv,
      createdBlock: s.createdBlock,
      live: s.live,
      supplied: s.state.totalSupplyAssets,
      borrowed: s.state.totalBorrowAssets,
      utilization: s.utilization,
      fee: s.state.fee,
    });
  }

  routes(): [RegExp, Handler][] {
    return [
      [/^\/healthz$/, () => ({ ok: true })],
      [/^\/api\/health$/, () => this.health()],
      [/^\/api\/markets$/, (_r, u) => {
        const all = u.searchParams.get("all") === "1";
        const list = [...this.sizes].sort((a, b) => (b.state.totalSupplyAssets > a.state.totalSupplyAssets ? 1 : b.state.totalSupplyAssets < a.state.totalSupplyAssets ? -1 : 0));
        return { count: this.sizes.length, live: this.sizes.filter((s) => s.live).length, markets: (all ? list : list.filter((s) => s.live)).map((s) => this.marketJson(s)) };
      }],
      [/^\/api\/board$/, () => this.board.board ?? { at: null, block: null, window: null, rows: [] }],
      [new RegExp(`^/api/markets/${ID}$`), (_r, _u, m) => {
        const id = m[1]!.toLowerCase();
        const s = this.sizes.find((x) => x.id === id);
        const known = marketById(this.db, id);
        if (!s && !known) return undefined;
        const first = this.db.prepare("SELECT MIN(ts) AS ts, COUNT(*) AS n FROM accruals WHERE market = ?").get(id) as { ts: number | null; n: number };
        return { market: s ? this.marketJson(s) : json(known), rate: this.board.row(id), history: { from: first.ts, accruals: first.n } };
      }],
      [new RegExp(`^/api/markets/${ID}/history$`), (_r, u, m) => {
        const id = m[1]!.toLowerCase();
        if (!marketById(this.db, id)) return undefined;
        const bucket = u.searchParams.get("bucket") ?? "day";
        if (bucket !== "hour" && bucket !== "day") throw new HttpError(400, "bucket is hour or day");
        const from = Number(u.searchParams.get("from") ?? 0);
        const to = Number(u.searchParams.get("to") ?? 2 ** 40);
        if (!Number.isFinite(from) || !Number.isFinite(to)) throw new HttpError(400, "from and to are unix seconds");
        return { id, bucket, points: historyOf(this.db, id, { from, to, bucket }) };
      }],
      [/^\/api\/wallet\/(0x[0-9a-fA-F]{40})\/loans$/, (_r, _u, m) => this.walletLoans(m[1]!.toLowerCase() as `0x${string}`)],
      [/^\/api\/quote\/lock$/, (_r, u) => {
        const market = marketParam(u);
        const params = this.paramsOf(market);
        if (!params) throw new HttpError(404, "not a Morpho market that lends USDG");
        const wallet = walletParam(u);
        const notional = amountParam(u, "notional");
        if (!wallet && notional === null) throw new HttpError(400, "give a wallet (to size the lock to its loan) or a notional");
        return lockQuote(this.client, this.board, this.reader, { market, term: termParam(u), wallet, notional }, params);
      }],
      [/^\/api\/quote\/earn$/, (_r, u) => {
        const market = marketParam(u);
        if (!this.paramsOf(market)) throw new HttpError(404, "not a Morpho market that lends USDG");
        const amount = amountParam(u, "amount");
        if (!amount) throw new HttpError(400, "give an amount (raw USDG units)");
        return earnQuote(this.board, this.reader, market, termParam(u), amount);
      }],
      [/^\/api\/quote\/cap$/, (_r, u) => {
        const market = marketParam(u);
        if (!this.paramsOf(market)) throw new HttpError(404, "not a Morpho market that lends USDG");
        const notional = amountParam(u, "notional");
        const strike = rateParam(u, "strike");
        if (!notional || strike === null) throw new HttpError(400, "give a notional (raw USDG units) and a strike (WAD a year)");
        return capQuote(this.board, this.reader, { market, term: termParam(u), notional, strike });
      }],
      ...this.extraRoutes,
    ];
  }

  private loop(name: string, everyMs: number, fn: () => Promise<unknown>) {
    const tick = async () => {
      if (this.stopped || this.busy.has(name)) return;
      this.busy.add(name);
      try {
        await fn();
        if (name === "board") this.lastError = null;
      } catch (e) {
        this.lastError = `${name}: ${describeRpcError(e)}`;
      } finally {
        this.busy.delete(name);
      }
    };
    void tick();
    const t = setInterval(tick, everyMs);
    t.unref();
    this.timers.push(t);
  }

  async start(opts: { api?: boolean } = {}) {
    await this.discoverOnce().catch((e) => (this.lastError = `discover: ${describeRpcError(e)}`));
    this.loop("board", this.cfg.pollMs * 3, () => this.boardOnce());
    this.loop("history", this.cfg.pollMs, () => this.historyOnce());
    this.loop("discover", 10 * 60_000, () => this.discoverOnce());
    for (const k of this.keepers.filter((x) => x.on)) this.loop(`keeper:${k.name}`, k.everyMs, () => k.run());
    if (opts.api !== false) this.server = await startApi(this.cfg.port, this.cfg.host, { routes: this.routes() }, this.stream);
  }

  async stop() {
    this.stopped = true;
    for (const t of this.timers) clearInterval(t);
    this.stream.close();
    await new Promise<void>((r) => (this.server ? this.server.close(() => r()) : r()));
    this.db.close();
  }
}
