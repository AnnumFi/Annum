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
