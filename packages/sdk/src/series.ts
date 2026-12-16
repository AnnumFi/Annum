// Principal and Yield: the calendar of series dates and the arithmetic of a split, written exactly like the contracts
// (SeriesCalendar, AnnumSeries, AnnumImpliedRate), so a date or a value computed here is the one the chain computes.
import { WAD, YEAR, mulDivDown } from "./morpho.js";
import { interestFor } from "./terms.js";

const DAY = 86_400;
/** How many month-ends and quarter-ends ahead a series may exist (SeriesCalendar). */
export const MONTHS_AHEAD = 3;
export const QUARTERS_AHEAD = 4;

/** 00:00:00 UTC on the first day of month `m` (1 to 12) of year `y`, in unix seconds. */
export const monthStart = (y: number, m: number): number => Date.UTC(y, m - 1, 1) / 1000;

/** The civil date of a unix time, UTC. */
export function civil(ts: number): { y: number; m: number; d: number } {
  const t = new Date(ts * 1000);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}

/** Whether `ts` is the end of a month: 00:00:00 UTC on the first day of the next one. */
export function isMonthEnd(ts: number): boolean {
  return ts % DAY === 0 && civil(ts).d === 1;
}

/** Whether `ts` is the end of a quarter: the end of March, June, September or December. */
export function isQuarterEnd(ts: number): boolean {
  return isMonthEnd(ts) && civil(ts).m % 3 === 1;
}

/** The `k`-th month-end strictly after `ts` (k from 1). */
export function monthEndAfter(ts: number, k: number): number {
  const { y, m } = civil(ts);
  const idx = y * 12 + (m - 1) + k;
  return monthStart(Math.floor(idx / 12), (idx % 12) + 1);
}

/** The `k`-th quarter-end strictly after `ts` (k from 1). */
export function quarterEndAfter(ts: number, k: number): number {
  const { y, m } = civil(ts);
  const idx = y * 12 + Math.floor((m - 1) / 3) * 3 + 3 * k;
  return monthStart(Math.floor(idx / 12), (idx % 12) + 1);
}

/** Every maturity that may exist at `ts`, earliest first: the next three month-ends and the next four quarter-ends. */
export function seriesSchedule(ts: number): number[] {
  const all = new Set<number>();
  for (let k = 1; k <= MONTHS_AHEAD; k++) all.add(monthEndAfter(ts, k));
  for (let k = 1; k <= QUARTERS_AHEAD; k++) all.add(quarterEndAfter(ts, k));
  return [...all].sort((a, b) => a - b);
}

/** Whether a maturity is in the schedule at `ts`: what the factory accepts. */
export const isScheduled = (maturity: number, ts: number): boolean => seriesSchedule(ts).includes(maturity);

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** The last day of the month a series ends with: "31 Jan 2027", as the token names carry it. */
export function seriesDate(maturity: number): string {
  const { y, m, d } = civil(maturity - 1);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

/** "Monthly" or "Quarterly". */
export const seriesKind = (maturity: number): "monthly" | "quarterly" => (isQuarterEnd(maturity) ? "quarterly" : "monthly");

/** Where an implied rate comes from (AnnumImpliedRate's sources). */
export const IMPLIED_SOURCES = ["none", "pools", "nearest pool", "morpho average"] as const;
export type ImpliedSource = (typeof IMPLIED_SOURCES)[number];
export const impliedSource = (n: number | bigint): ImpliedSource => IMPLIED_SOURCES[Number(n)] ?? "none";

/** What `amount` of Principal is worth today at an implied `rate` (WAD a year) with `left` seconds to maturity,
 *  rounded down as AnnumImpliedRate.valueOf: amount / (1 + rate * left / 365 days). Yield is the rest. */
export function principalValue(amount: bigint, rate: bigint, left: bigint): bigint {
  if (left <= 0n) return amount;
  return mulDivDown(amount, WAD * YEAR, WAD * YEAR + rate * left);
}

export const yieldValue = (amount: bigint, rate: bigint, left: bigint): bigint => amount - principalValue(amount, rate, left);

/** The interest `amount` of Yield collects to maturity if Morpho's supply rate averaged `rate` (simple, rounded
 *  down): an expectation at that rate, never a promise. */
export const expectedInterest = (amount: bigint, rate: bigint, left: bigint): bigint => (left <= 0n ? 0n : interestFor(amount, rate, left));

/** Interest owed to a Yield balance between two supply indices, in Morpho shares, rounded down as AnnumSeries:
 *  yield * (1 / from - 1 / to) * 1e24. */
export function interestShares(yieldAmount: bigint, from: bigint, to: bigint): bigint {
  if (from === 0n || to <= from) return 0n;
  return (yieldAmount * (to - from) * 10n ** 24n) / (from * to);
}

/** One series, as the engine serves it (`GET /api/series`). Amounts and rates are decimal strings of raw units. */
export interface SeriesView {
  address: `0x${string}`;
  market: `0x${string}`;
  collateralSymbol: string | null;
  maturity: number;
  date: string;
  kind: "monthly" | "quarterly";
  principal: `0x${string}`;
  feed: `0x${string}` | null;
  name: string;
  symbol: string;
  matured: boolean;
  paused: boolean;
  principalSupply: string;
  yieldSupply: string;
  totalAssets: string;
  index: string;
  maturityIndex: string;
  implied: { rate: string | null; source: ImpliedSource; ready: boolean };
  /** what one USDG of Principal is worth today at the implied rate (null when there is no rate) */
  principalPrice: string | null;
}

export interface SeriesList {
  deployed: boolean;
  at: number | null;
  factory: `0x${string}` | null;
  implied: `0x${string}` | null;
  schedule: number[];
  series: SeriesView[];
}

export interface SeriesHolding {
  series: `0x${string}`;
  market: `0x${string}`;
  maturity: number;
  date: string;
  matured: boolean;
  principal: string;
  yield: string;
  claimable: string;
  /** what redeeming all of the Principal pays now (before maturity: at the index now) */
  principalAssets: string;
}

export interface SplitQuote {
  available: boolean;
  reason?: string;
  series: `0x${string}`;
  amount: string;
  /** Principal and Yield received, each */
  minted?: string;
  maturity: number;
  secondsLeft: number;
  impliedRate?: string | null;
  impliedSource?: ImpliedSource;
  /** what the Principal and the Yield are worth today at the implied rate */
  principalValue?: string | null;
  yieldValue?: string | null;
  /** the Yield's interest to maturity if Morpho's rate averaged the implied rate */
  expectedInterest?: string | null;
}
