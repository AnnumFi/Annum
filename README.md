<img src=".github/readme/masthead.jpg" alt="Annum. Fixed rates, per annum." width="100%">

> **An open source fixed rate protocol on Robinhood Chain.** Morpho lends hundreds of millions of USDG at a rate that
> moves with every borrow and every repayment. Annum lets a borrower lock that rate, a lender earn a fixed one, and
> anyone cap what they pay, for 7, 30, 90 or 180 days, settled against the rate Morpho itself charges.

|  |  |
| :-- | :-- |
| **Markets** | Every live Morpho USDG market on Robinhood Chain, read from Morpho's own contracts |
| **Instruments** | Rate locks, fixed-rate deposits, rate caps, limit orders, liquidity vaults, Principal and Yield |
| **Terms** | 7, 30, 90 and 180 days, all quoted per annum |
| **Settlement** | The growth of Morpho's share price on chain. No keeper, no outside price |
| **Governance** | A 48 hour timelock, bounds written into every contract, a guardian that can only halt |
| **Builders** | A typed TypeScript SDK, an MCP server for AI agents, a read-only JSON API |
| **License** | MIT |

### Contents

[The floating rate](#the-floating-rate) · [Three ways to fix it](#three-ways-to-fix-it) · [Where the rate comes from](#where-the-rate-comes-from) · [How a quote is priced](#how-a-quote-is-priced) · [Margin, health and the end of a term](#margin-health-and-the-end-of-a-term) · [The rate curve and limit orders](#the-rate-curve-and-limit-orders) · [Liquidity](#liquidity) · [Safety](#safety) · [Architecture](#architecture) · [The contracts](#the-contracts) · [For builders](#for-builders) · [$ANNUM](#annum) · [Running it](#running-it) · [Tests](#tests)

<br>

## The floating rate

A Morpho loan has no fixed price. Its rate is set second by second by how much of the market is borrowed: when
utilization climbs, the rate climbs with it, and nobody asks the borrower first. The loan that costs one rate today
can cost several points more next month, and a lender sees the same swings from the other side. The live history of
every market, from Morpho's first block, is on the site's rate board.

Banks and funds have handled this for decades with interest rate swaps: one side pays a fixed rate, the other pays
whatever the floating rate turns out to be, and the difference settles at the end. Annum is that instrument, built for
Morpho's USDG markets and open to any wallet.

## Three ways to fix it

**Lock your rate.** A borrower locks the rate of a Morpho loan for a term. Underneath it is a swap that pays a fixed
rate and receives Morpho's own borrow rate on the same amount, linked to the loan it covers. Whatever Morpho charges,
the swap pays back the difference above the fixed rate and collects the difference below it. It can renew itself at
the end of each term, within a rate limit the holder sets.

**Earn a fixed rate.** One USDG deposit goes into Morpho and its rate is locked in the same transaction. At the end of
the term the position holds exactly the deposit plus the fixed interest, whichever way Morpho's supply rate went.

**Rate caps.** Pay once, up front, and for the term never pay above your number. A cap pays out the average rate above
the strike, up to 25 points above it, on the notional you choose. There is no margin and nothing to watch.

**Principal and Yield.** Split a Morpho USDG deposit in two: Principal, one USDG a unit at the end of the month or
quarter its series ends, and Yield, every unit of the floating interest until then, claimable any day. Recombine the
two at any time, or redeem Principal at maturity in one step. A series exists for each of the next three month-ends and
four quarter-ends, by rule, and each publishes an implied fixed rate on chain. Details in [docs/SERIES.md](docs/SERIES.md).

Every swap and cap is an ERC-721 token, so a position can be held, moved or used by other contracts like anything else
a wallet owns.

## Where the rate comes from

Annum never asks anyone what the rate was. Morpho keeps a share price for every market's borrowers and suppliers, and
that share price grows by exactly the interest charged. The floating leg of every swap is the growth of that index
between two moments, read from Morpho's contracts in the same transaction.

```
floating paid over a term  =  notional × ( index_end / index_start − 1 )
fixed paid over a term     =  notional × fixedRate × days / 365
```

Prices are set against a **6 hour time-averaged rate**: the growth of the index since the newest observation at least
6 hours old, read as a simple yearly rate. A borrow that spikes the rate for one block moves that average by almost
nothing. A rate that stays up moves it within hours, which is the honest signal.

## How a quote is priced

Each market has a pool per side and per term, eight in all. A pool's liquidity sits in a band around the 6 hour
average and re-centres on it every block, so it is always placed around the current rate with no keeper. Inside the
band the price is a straight line in the pool's imbalance `E`:

```
rate(E)  =  average  +  width × E / K            width 3% to start, bounded 0.5% to 20%
```

A trade gets the average of that line over its own size, and no trade may push the imbalance past `K` unless it brings
it back. The fee is shown as a fee, not hidden in a spread: `feeRate` a year on the notional for the term, 0.2% to
start and never above 1%. Closing early refunds the fee for the time that was left.

## Margin, health and the end of a term

| Rule | Value | Where it lives |
| :-- | :-- | :-- |
| Initial margin | 10% a year over the term, plus 0.2% | `AnnumSwaps.setRules`, inside bounds in code |
| Maintenance | 6% a year over the term left, plus 0.1% | same |
| Stock tokens as margin | NVDA and TSLA on 24/7 feeds, SPY on its 24/5 feed; 30% haircut, 50% once a feed is stale | `MarginAssets` |
| Loss limit | Any amount up to the margin; a stop closes the swap once it is reached | set by the holder |
| Liquidation | A one hour auction with a discount of up to 5% | `AnnumSwaps` |

Health is measured at the market: a swap is worth its margin, its result so far, and the value of the time it has
left at the pool's unwind rate, less the fee to close. At maturity anyone may settle a swap. The holder is credited
and claims it, so a wallet that cannot receive, such as a frozen one, never blocks anyone else.

## The rate curve and limit orders

The mid price of every pool is published as an expected rate for 7, 30, 90 and 180 days on both sides, and each one is
also an AggregatorV3 feed (`AnnumRateFeed`) any contract can read. Limit orders hold their USDG in a contract with no
owner and run the moment a pool's rate reaches the limit, by whoever calls them first.

## Liquidity

Liquidity comes from one ERC-4626 vault per market, spread across its eight pools from the first deposit so every term
trades on day one.

```
borrow side   7d 6%   30d 13%   90d 12%   180d 14%
supply side   7d 6%   30d 13%   90d 12%   180d 14%
idle          10%  (never below 2%, kept for withdrawals)
```

Depositors earn the pools' fees and carry their positions. Anyone may call `rebalance()` to restore the split.

## Safety

- **Nothing is upgradeable.** No proxy, and no `delegatecall` except to one library whose address is fixed at deploy.
- **Rules change slowly and within limits.** Every contract with an owner is owned by a 48 hour timelock, and every
  setting has bounds written into the code that the timelock itself cannot pass.
- **The guardian can only stop things.** It can halt a market, a pool, a margin token or a vault's deposits, and lift
  its own halts. It cannot move funds or change a rule.
- **A market that looks wrong stops taking risk.** The oracle reports a status for every market: not listed, halted,
  rate model down, average not ready, Morpho's price oracle down, a rate jump, or a loss in the last day. Anything but
  OK stops new positions; closing, settling and withdrawing keep working.
- **Holders never need Annum to get out.** Close, settle, withdraw and redeem are plain contract calls, available
  without this site or its engine.
- **Pull payments for third parties.** Settle, stop and liquidate credit the holder instead of pushing tokens.

The full self review, with what each contract trusts, the invariants and how they are tested, is in
[docs/SECURITY_REVIEW.md](docs/SECURITY_REVIEW.md). It is not an external audit.

## Architecture

```mermaid
flowchart LR
    subgraph chain["Robinhood Chain"]
        M[("Morpho<br>USDG markets")]
        O["RateOracle<br>index · 6h average · status"]
        P["RatePools<br>8 pools a market"]
        S["AnnumSwaps<br>locks · earn"]
        C["AnnumCaps"]
        R["AnnumOrders"]
        V["AnnumVault<br>ERC-4626"]
        F["AnnumRateFeed"]
        T["AnnumTimelock<br>48 hours"]
    end
    E["Engine<br>history · board · quotes · keepers"]
    W["Site, SDK, MCP"]

    M -- share price --> O
    O --> P
    P --> S & C & R
    V -- liquidity --> P
    P --> F
    T -. rules .-> O & P & S & C & V
    E -- reads --> M & O & P
    W -- JSON API --> E
    W -- unsigned transactions --> S & C & R & V
```

A lock, start to end:

```mermaid
sequenceDiagram
    autonumber
    participant U as Wallet
    participant S as AnnumSwaps
    participant P as RatePools
    participant O as RateOracle
    participant M as Morpho
    U->>S: open(pool, notional, margin, limitRate, linkLoan)
    S->>O: status and 6h average
    S->>P: quote and book the trade
    S->>M: index at the start
    Note over U,M: the term runs; Morpho charges what it charges
    U->>S: settle (anyone, from maturity)
    S->>M: index at the end
    S-->>U: fixed against floating, credited to the holder
```

## The contracts

Solidity 0.8.26, Foundry, in [`contracts/src`](contracts/src). Every function and event is listed in
[docs/CONTRACTS.md](docs/CONTRACTS.md), and the reasoning behind each choice in [docs/DECISIONS.md](docs/DECISIONS.md).

| Contract | What it does |
| :-- | :-- |
| `RateOracle` | Morpho's indices, the spot and 6 hour average rates, observations and the circuit breaker |
| `RatePools` | The other side of every swap and cap: prices, liquidity, the open-interest cap |
| `AnnumSwaps` + `SwapsExt` | Locks, swaps and earn positions: margin, settlement, renewal, stops, liquidation |
| `AnnumPositions` | The ERC-721 of every swap and cap |
| `MarginAssets` | Stock tokens accepted as margin and their Chainlink valuation |
| `AnnumCaps` | Rate caps: premiums, reserves, settlement |
| `AnnumOrders` | Limit orders, no owner |
| `AnnumVault` | One ERC-4626 liquidity vault per market |
| `AnnumRateFeed` | A pool's expected rate as an AggregatorV3 feed |
| `AnnumLens` | Read-only views for the site and the SDK |
| `AnnumTimelock` | Owns every contract that has an owner; 48 hours at least |
| `AnnumBurnPot` | Buys $ANNUM and burns it; no owner, no withdrawal |
| `AnnumSeriesFactory` | Principal and Yield series on the dates the rule sets: the register, listing, the split pause |
| `AnnumSeries` + `AnnumPrincipal` | One series: its Morpho deposit, the Yield token and the Principal token |
| `AnnumImpliedRate` + `AnnumSeriesRateFeed` | Each series' implied fixed rate, and that rate as an AggregatorV3 feed |

## For builders

**SDK** (`annum-sdk`, TypeScript, one dependency): every engine route as a typed call, direct reads of Morpho, Annum's
arithmetic in exact integers that match the contracts, and unsigned transactions for every action.

```ts
import { Annum, parseUsdg } from "annum-sdk";

const annum = new Annum({ engineUrl: "https://annumfi.fun/api/engine" });
const board = await annum.board();                       // every live Morpho USDG market, largest first
const quote = await annum.quoteLock({ market: board.rows[0].id, term: 30, notional: parseUsdg("25000") });
const txs = await annum.prepareLock(order);              // for the user's own wallet to sign
```

**MCP server** (`annum-mcp`): lets an AI agent read the rates, quote a lock, an earn position or a cap, and prepare
the transactions. It never holds a key and never sends anything.

```json
{ "mcpServers": { "annum": { "command": "npx", "args": ["-y", "annum-mcp"], "env": { "ANNUM_ENGINE_URL": "https://annumfi.fun/api/engine" } } } }
```

**API**: the engine's public routes, all read only: the rate board, full history from Morpho's first block, the curve,
quotes, pools, vaults, positions, the burn log and uptime.

Full references: [SDK](docs/SDK.md) · [MCP](docs/MCP.md) · [API](docs/API.md) · [addresses](docs/ADDRESSES.md).

## $ANNUM

The Annum token launches on Pons on Robinhood Chain. ANNUM is bought back and burned through `AnnumBurnPot`, a
contract with no owner and no withdrawal. At most every 30 minutes, anyone may call the burn; each one spends at most
1% of the market's depth, and the pot checks that the total supply fell by exactly what it burned. Every burn is in
the public burn log. Details in [docs/TOKEN.md](docs/TOKEN.md).

## Running it

```bash
npm install

cd contracts && forge test                               # RPC_URL="" skips the fork tests
cd engine && npx vitest run && npm start                 # serves Morpho's real rates with no settings
cd engine && npx tsx scripts/backfill.ts                 # the whole rate history, from Morpho's first block
cd packages/sdk && npx vitest run
cd packages/mcp && npx vitest run
cd web && ENGINE_URL=http://127.0.0.1:8788 npm run dev   # the site on a local engine
scripts/phase1-local.sh                                  # Principal and Yield on a local fork: anvil, deploy, engine, site
```

| Path | |
| :-- | :-- |
| [`contracts/`](contracts) | Foundry: contracts, unit, fuzz, invariant and fork tests, deploy scripts |
| [`engine/`](engine) | Node and SQLite: market discovery, rate history, the live board, quotes, positions, keepers, the API |
| [`packages/sdk`](packages/sdk) | `annum-sdk` |
| [`packages/mcp`](packages/mcp) | `annum-mcp` |
| [`web/`](web) | The site: Next.js, every page on the engine's routes, practice mode, legal and risk pages |
| [`docs/`](docs) | Contracts, decisions, Principal and Yield, API, SDK, MCP, addresses, security review, token |

## Tests

| Suite | |
| :-- | :-- |
| Contracts | Unit, fuzz and invariant tests in Foundry, plus fork tests against the live Morpho markets on Robinhood Chain |
| Shared vectors | The SDK and the contracts compute the same integers, checked against one set of test vectors |
| Engine | Market discovery, history replay, the API and every keeper, against a fake Morpho |
| SDK and MCP | The client, the arithmetic and every tool |
| Site | Every page rendered against a stub engine in a real browser: phone widths, the menu, practice mode, the wallet |
| Rehearsal | The whole launch replayed on a local fork of Robinhood Chain |

<br>

---

<sub>Annum is experimental software, used entirely at your own risk. Rates and positions can move against you, and
tokens and positions can lose all their value. Nothing here is advice or a promise of any return. Robinhood Chain only.
See [SECURITY.md](SECURITY.md) to report a vulnerability. MIT license.</sub>
