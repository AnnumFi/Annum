# Annum

Fixed rates on Robinhood Chain, built on Morpho's USDG lending markets.

Morpho lends hundreds of millions of USDG on Robinhood Chain at rates that float with every borrow and repayment.
Annum fixes them:

- **Lock your rate.** A borrower locks the rate of a Morpho loan for 7, 30, 90 or 180 days: a swap that pays a fixed
  rate and receives Morpho's own borrow rate, sized to the loan and linked to it, renewed automatically if wanted.
- **Earn a fixed rate.** One USDG deposit goes into Morpho and its rate is locked in the same transaction; at the end
  it holds exactly the deposit plus the fixed interest.
- **Rate caps.** Pay once, and for the term never pay above your number (up to 25 points above it).

Every swap settles against the rate Morpho itself charges: the change of Morpho's share price, read from Morpho's
contracts on chain, so the floating side needs no keeper and no outside price. Prices come from rate pools whose
liquidity sits in a band around Morpho's 6 hour average rate and moves with it.

## In this repository

| | |
| --- | --- |
| `contracts/` | Foundry: the rate oracle, rate pools, swaps (ERC-721 positions), caps, limit orders, liquidity vaults, the expected-rate feed, the lens, the 48 hour timelock, the token's splitter and burn pot; unit, fuzz, invariant and fork tests; deploy scripts |
| `engine/` | Node and SQLite: Morpho market discovery, the full rate history from Morpho's first block, the live rate board, quotes, positions, vault data, the burn log, uptime, keepers; a read-only JSON API |
| `packages/sdk` | `annum-sdk`: typed client, exact arithmetic, ABIs, unsigned transactions |
| `packages/mcp` | `annum-mcp`: an MCP server for AI agents |
| `web/` | The site: Next.js, every page on the engine's routes, practice mode, terms, privacy and risk |
| `docs/` | API, SDK, MCP, contracts, addresses, decisions, security review, token |

## Running it

```
npm install
cd contracts && forge test          # RPC_URL="" skips the fork tests
cd engine && npx vitest run && npm start
cd packages/sdk && npx vitest run
cd packages/mcp && npx vitest run
cd web && npm run lint && npm run typecheck && npm test   # builds the site and checks every page against a stub engine
cd web && ENGINE_URL=http://127.0.0.1:8788 npm run dev    # the site on a local engine
```

The engine needs no settings to serve Morpho's real rates (see `engine/.env.example`); `npx tsx scripts/backfill.ts`
reads the whole rate history first.

## Status

Built and tested; not deployed. Robinhood Chain only. Using Annum is at your own risk: rates and positions can move
against you, nothing here is advice or a promise of any return. See [SECURITY.md](SECURITY.md) and
[docs/SECURITY_REVIEW.md](docs/SECURITY_REVIEW.md). MIT license.
