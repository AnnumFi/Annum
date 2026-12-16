// Words for Principal and Yield, shared by the server-rendered split page and the client desks (a function exported
// from a client module cannot be called on the server).
import type { SeriesView } from "annum-sdk";
import { marketName } from "./format";

/** Where an implied rate came from, in plain words. */
export const sourceText = (s: string | undefined) =>
  s === "pools" ? "From Annum's supply pools for the time left" : s === "nearest pool" ? "From the nearest supply pool with a price" : s === "morpho average" ? "Morpho's 6 hour average, no pool has a price yet" : "Not ready";

/** "USDe / USDG, ends 31 Jan 2027" */
export const seriesName = (s: Pick<SeriesView, "collateralSymbol" | "date">) => `${marketName(s.collateralSymbol)}, ends ${s.date}`;
