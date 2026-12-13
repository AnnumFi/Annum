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
