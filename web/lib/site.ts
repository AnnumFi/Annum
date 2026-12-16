// Names, links and the page list, in one place.
export const SITE = {
  name: "Annum",
  url: (process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3400").replace(/\/$/, ""),
  line: "Fixed rates on Robinhood Chain",
  description: "Lock the rate of a Morpho USDG loan, or earn a fixed rate, for 7, 30, 90 or 180 days on Robinhood Chain. Every rate quoted per annum.",
  github: process.env.NEXT_PUBLIC_GITHUB_URL || "https://github.com/AnnumFi/Annum",
  x: process.env.NEXT_PUBLIC_X_URL || "https://x.com/AnnumFi",
  buy: process.env.NEXT_PUBLIC_BUY_URL || "",
};

/** The header's section nav. */
export const NAV = [
  { href: "/token", label: "$ANNUM" },
  { href: "/markets", label: "Rates" },
  { href: "/loan", label: "Borrow" },
  { href: "/lock", label: "Lock" },
  { href: "/earn", label: "Earn" },
  { href: "/split", label: "Split" },
  { href: "/caps", label: "Caps" },
  { href: "/liquidity", label: "Liquidity" },
  { href: "/practice", label: "Practice" },
  { href: "/roadmap", label: "Roadmap" },
  { href: "/stats", label: "Stats" },
] as const;

/** Every page, grouped as the menu and the footer show them. */
export const GROUPS = [
  {
    title: "Fix a rate",
    links: [
      { href: "/loan", label: "Fixed-rate loan" },
      { href: "/lock", label: "Lock your rate" },
      { href: "/earn", label: "Earn a fixed rate" },
      { href: "/split", label: "Principal and Yield" },
      { href: "/caps", label: "Rate caps" },
      { href: "/liquidity", label: "Provide liquidity" },
      { href: "/orders", label: "Limit orders" },
      { href: "/practice", label: "Practice mode" },
    ],
  },
  {
    title: "Read the market",
    links: [
      { href: "/markets", label: "Rate board" },
      { href: "/curve", label: "Rate curve" },
      { href: "/portfolio", label: "Portfolio" },
      { href: "/token", label: "$ANNUM" },
    ],
  },
  {
    title: "Builders",
    links: [
      { href: "/docs/sdk", label: "SDK" },
      { href: "/docs/mcp", label: "MCP server" },
      { href: "/docs/api", label: "API" },
    ],
  },
  {
    title: "The record",
    links: [
      { href: "/status", label: "Status" },
      { href: "/stats", label: "Stats" },
      { href: "/contracts", label: "Contracts" },
      { href: "/roadmap", label: "Roadmap" },
      { href: "/legal/risk", label: "Risk" },
      { href: "/legal/terms", label: "Terms" },
      { href: "/legal/privacy", label: "Privacy" },
    ],
  },
] as const;

/** The menu on a wide screen, where the header links already show the main pages: only what they do not. */
export const MENU_WIDE = [
  { title: "Your desk", links: [{ href: "/portfolio", label: "Portfolio" }, { href: "/orders", label: "Limit orders" }] },
  { title: "Builders", links: [{ href: "/docs/sdk", label: "SDK" }, { href: "/docs/mcp", label: "MCP server" }, { href: "/docs/api", label: "API" }] },
  { title: "The record", links: [{ href: "/status", label: "Status" }, { href: "/stats", label: "Stats" }, { href: "/contracts", label: "Contracts" }, { href: "/roadmap", label: "Roadmap" }] },
  { title: "Legal", links: [{ href: "/legal/risk", label: "Risk" }, { href: "/legal/terms", label: "Terms" }, { href: "/legal/privacy", label: "Privacy" }] },
] as const;

export const NOT_LIVE = "Opens when the contracts are live";

/** The terms Annum runs, in days. No pool runs longer than 180. */
export const TERM_DAYS = [7, 30, 90, 180] as const;
