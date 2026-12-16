// The roadmap, as the roadmap page prints it: ten phases of four parts each. A phase carries a state once it has one:
// "built" when its contracts, engine, SDK and site are in the repository with their tests, "live" once its contracts
// are deployed on Robinhood Chain. `href` is where it can be used. No state carries a date.
export type PhaseState = "built" | "live";
export type Phase = { name: string; about: string; parts: readonly [string, string, string, string]; state?: PhaseState; href?: string };

export const STATE_LABEL: Record<PhaseState, string> = { built: "Built", live: "Live" };

export const PHASES: readonly Phase[] = [
  {
    name: "Principal and Yield",
    about: "Tokens",
    state: "built",
    href: "/split",
    parts: [
      "Split any Morpho USDG deposit into a Principal token, fixed and redeemed in full at maturity, and a Yield token that collects all the floating interest",
      "Maturity series every month and every quarter",
      "Recombine both halves any time, or redeem Principal at maturity in one step",
      "A live implied fixed rate for every series, on chain",
    ],
  },
  {
    name: "The rate AMM",
    about: "Trading",
    parts: [
      "An AMM built for rates, its liquidity tightening around the expected rate as maturity nears",
      "One click from USDG straight into Principal or Yield",
      "Liquidity providers earn swap fees plus the underlying Morpho yield",
      "Price impact and the implied rate shown before every trade",
    ],
  },
  {
    name: "Stock token rates",
    about: "Stocks",
    parts: [
      "Rate pools for every stock token market, NVDA, TSLA, SPY and more",
      "Cross margin, one account backing many positions at once",
      "Margin that earns Morpho's supply rate while it is posted",
      "Pricing that keeps every term trading through stock market closures and weekends",
    ],
  },
  {
    name: "Every market",
    about: "Listing",
    parts: [
      "Automatic listing of any Morpho USDG market above a size threshold",
      "Isolated risk, so one market can never touch another",
      "A health page for every market, with depth, utilization and rate history",
      "Listing rules written into the contracts, not decided by a person",
    ],
  },
  {
    name: "Protection",
    about: "Automation",
    parts: [
      "Rate alerts the moment Morpho crosses your level",
      "Auto protect, locking or capping your loan by itself on your rule",
      "Take profit on every swap, closing it when it is worth what you want",
      "Refinance in one step, moving a loan to a cheaper market and keeping your fixed rate",
    ],
  },
  {
    name: "The position market",
    about: "Secondary",
    parts: [
      "An open market to sell or buy any running lock, deposit, cap, Principal or Yield token before it ends",
      "Partial sales, splitting a position and selling only part of it",
      "Positions accepted as collateral on Morpho",
      "Price history for every kind of position",
    ],
  },
  {
    name: "Vault strategies",
    about: "Vaults",
    parts: [
      "One vault across every market, for a single deposit",
      "Fixed income ladders spreading deposits across maturities",
      "Strategies by risk level, from conservative to active",
      "Vault shares accepted as collateral on Morpho",
    ],
  },
  {
    name: "Fixed rate credit",
    about: "Credit",
    parts: [
      "Term loans that settle at maturity, fixed from day one",
      "Borrowing against Principal tokens",
      "One click loops for leveraged fixed yield, with the risk shown up front",
      "Fixed rate credit lines that roll by themselves",
    ],
  },
  {
    name: "Builders, agents and mobile",
    about: "Reach",
    parts: [
      "SDK and MCP 1.0",
      "Plugins for every major AI agent framework",
      "Rate webhooks and an embeddable fixed rate widget for any site",
      "A native Annum app for phones",
    ],
  },
  {
    name: "The rate of Robinhood Chain",
    about: "Benchmark",
    parts: [
      "One chain wide term rate index, every market combined into a single benchmark",
      "Rate futures that settle against the index",
      "The index's full history kept on chain",
      "A methodology fixed in code that nobody can change quietly",
    ],
  },
];

const ORDINAL = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
export const phaseNo = (i: number) => String(i + 1).padStart(2, "0");
export const phaseId = (i: number) => `phase-${phaseNo(i)}`;
export const phaseWord = (i: number) => ORDINAL[i] ?? String(i + 1);

/** How many phases are in each state, for the page's head: "One built", "Two live, one built", "None built yet". */
export function stateLine(phases: readonly Phase[] = PHASES): string {
  const live = phases.filter((p) => p.state === "live").length;
  const built = phases.filter((p) => p.state === "built").length;
  const word = (n: number) => { const w = phaseWord(n - 1); return w.charAt(0).toUpperCase() + w.slice(1); };
  if (!live && !built) return "None built yet";
  const parts = [live ? `${word(live)} live` : "", built ? `${live ? phaseWord(built - 1) : word(built)} built` : ""].filter(Boolean);
  return parts.join(", ");
}
