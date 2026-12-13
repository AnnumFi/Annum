# Decisions

Choices made while building Annum, and why. Newest at the bottom of each section.

## Reading the real rate

- **Morpho's own deployment, never a guess.** Morpho is not at its usual address on Robinhood Chain; the address came
  from Morpho's documentation and was accepted only after the chain confirmed it (the rate model's `MORPHO()` points
  back at it, and every market id is the hash of the parameters Morpho returns for it).
- **A market lends USDG only when its loan token is USDG's address.** Ten markets lend a token named USDG that is not
  USDG; discovery ignores symbols entirely.
- **Discovery from Morpho's CreateMarket events,** read from block 286 (Morpho's first event) in spans of at most
  10,000,000 blocks, the node's limit for one request, halving a span whenever the node refuses it. The Morpho API was
  used once, only as a cross-check: it lists the same 518 markets.
- **"Live" means somebody borrows from the market right now.** 73 of 518 USDG markets qualify; the rest are listed but
  have no rate worth locking.
- **The floating rate is the change of Morpho's share price.** The borrow index is the price of one borrow share and the
  supply index the price of one supply share, both with Morpho's virtual offsets (`(assets + 1) / (shares + 1e6)`),
  scaled by 1e24 so they start near 1e18. A loan grows exactly as the borrow index, a deposit exactly as the supply
  index, so a swap that pays the change of an index pays exactly what Morpho charged or paid.
- **Accrued in a view, no keeper.** The index "now" adds the interest since Morpho's last update the way Morpho does it
  (its rate model's view, three Taylor terms, the fee as new supply shares). The fork test checks that this equals
  Morpho's own stored index after Morpho accrues, on the real markets.
- **The index is not strictly monotone.** Morpho rounds a repay up to whole units, so a repay of a few shares takes one
  unit off the total debt and the borrow index can fall by one unit over the total borrowed (about 1e-13 on the large
  markets). Every floating leg is floored at zero for this reason.
- **Spot rate** = the rate model's answer for the accrued state (elapsed time zero): the rate at this moment, using the
  rate-at-target Morpho stored at its last update. Rates are quoted per year, simple, 365 days (APR).
- **Annum prices against a time-averaged rate, not the spot rate.** The average is the growth of the index since the
  newest observation at least 6 hours old, as a simple yearly rate. A borrow that lifts the rate for one block adds
  almost nothing (two seconds at 200% moves a 5% average by under 0.02 points); a rate that stays up moves it in
  proportion to the time it stays. The window is set by the timelock between 1 hour and 7 days.
- **Observations need no keeper.** RateOracle keeps 96 observations a market, written by `poke` at most every
  window / 48. Every Annum contract pokes on use and the keeper pokes, but if nobody does, the average just covers a
  longer stretch (still the real growth of the index). An average covering less than a quarter of the window is "not
  ready" and nothing is quoted on it, which is the case for the first 90 minutes after a market is listed.
- **The average reads compounded growth as simple interest,** like the floating leg does, so the two agree. Over a long
  stretch with no poke it reads slightly above the per-second rate (by about rate times span over two).
- **The history is a replay of Morpho's events, not a series of reads.** The node prunes historical state within
  minutes, so the past cannot be read; but Morpho emits every change to a market's totals, and AccrueInterest carries
  the exact per-second rate charged since the previous update. Replaying Supply, Withdraw, Borrow, Repay, Liquidate,
  AccrueInterest and SetFee from block 286 rebuilds every USDG market's totals, and so both indices, after every
  accrual. `scripts/backfill.ts` then compares the replay with Morpho's live totals at the block it reached.
- **Block times between read blocks are interpolated.** Logs from this node carry no timestamp, and reading the time
  of every block with an event would take hours. During the backfill each range's two end blocks are read exactly and
  the blocks between are placed linearly (the chain makes about ten blocks a second, so the error is a few minutes at
  most); once the engine follows the head, ranges are short and every block's time is read (`ts_exact = 1`). Index
  values are exact either way; only the time axis is approximate in the backfilled part.
- **Spans adapt to density:** 100,000 blocks to start, doubled while a range returns under 2,000 logs (up to 500,000),
  halved above 6,000, and split in two whenever the node refuses (over 10,000 results or its time budget).

## The swap engine

- **One swap = one ERC-721 token** (`AnnumPositions`, created by the swaps contract in its constructor so the minter can
  never be anyone else). Keeping the token in its own contract also keeps AnnumSwaps under the 24 KB code limit; the
  stock-margin loops and the roll plan live in a linked library (`SwapsExt`) for the same reason.
- **Both legs run until settlement.** The node prunes old state, so the index at the exact maturity second cannot be
  read later. Instead a swap's fixed and floating legs both run until it is settled; settlement opens at maturity, the
  keeper calls it within a minute, and anyone else may. An extra minute adds a minute of both legs at the agreed rate,
  which is fair to both sides.
- **Margin rules** (timelock, inside bounds fixed in code): initial margin = notional x (10% a year over the term +
  0.2%), maintenance = notional x (6% a year over the time left + 0.1%). A 30 day swap on 100,000 USDG needs 1,022 USDG
  to open. Withdrawals must leave the initial margin for the time left.
- **Stock tokens as margin**: NVDA and TSLA on their 24/7 Chainlink feeds, SPY on its 24/5 feed. Haircut 30% while the
  feed is fresh, 50% once it is older than its heartbeat (SPY over a weekend). A feed that does not answer at all counts
  zero, and its token is never sold in a liquidation (it goes back to the owner). Prices are turned into USDG with the
  USDG / USD feed when it reads between 0.5 and 2 dollars, else one to one. At most three stock tokens per swap.
- **Pull payments for third-party actions.** Settle, stop and liquidate credit the owner (`owed`, `owedToken`) instead
  of pushing tokens, so a wallet that cannot receive (USDG can freeze addresses) never blocks a keeper or liquidator.
