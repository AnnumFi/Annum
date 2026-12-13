# SDK (`annum-sdk`)

TypeScript, ESM, one dependency (viem). Everything Annum's site, engine and MCP server use: the engine's routes as
typed calls, direct reads of Morpho from the chain, Annum's arithmetic in exact integers (the same numbers the
contracts compute, checked by shared test vectors), the contract ABIs, and unsigned transactions for every action.

```ts
import { Annum, formatRate, parseUsdg } from "annum-sdk";

const annum = new Annum({ engineUrl: "https://<engine host>/api" });
const board = await annum.board();
const quote = await annum.quoteLock({ market: board.rows[0].id, term: 30, wallet: "0x..." });
const txs = await annum.prepareLock({ pool: annum.poolId(board.rows[0].id as `0x${string}`, "borrow", 30),
  notional: BigInt(quote.notional as string), margin: parseUsdg("3000"), maxFee: BigInt(quote.fee as string) * 2n,
  limitRate: BigInt(quote.lockedRate as string) + 10n ** 15n, wallet: "0x...", autoRoll: true });
// send each tx with the user's wallet, in order: { chainId: 4663, to, data, value }
```

Units: USDG amounts are `bigint` raw units (6 decimals); rates and indices are WAD `bigint` (1e18 = 100% a year).
Engine responses carry them as decimal strings. Never pass a float: use `parseUsdg("1000.50")` and `parseRate("4.25")`.

## `new Annum(options)`

| Option | |
| --- | --- |
| `engineUrl` | the engine's API root (`https://<host>/api`); needed for everything that reads the engine |
| `rpcUrl` | a Robinhood Chain node for direct reads (the public node when absent) |
| `client` | a viem `PublicClient` instead of `rpcUrl` |
| `fetch` | a fetch implementation (tests, server rendering) |
| `contracts` | Annum's addresses; read from the engine's `/api/contracts` when absent |

Engine errors throw `EngineError` with the HTTP `status` and the engine's message.

## Engine reads (one per route, see API.md)

| Call | Route |
| --- | --- |
| `board()` | `GET /api/board` |
| `markets(all?)` | `GET /api/markets` |
| `market(id)` | `GET /api/markets/:id` |
| `history(id, { bucket, from, to })` | `GET /api/markets/:id/history` |
| `curve(market)` | `GET /api/curve` |
| `curveHistory(pool, { from, to })` | `GET /api/curve/history` |
| `pools()` | `GET /api/pools` |
| `lookback(market, { days, notional })` | `GET /api/lookback` |
| `walletLoans(wallet)` | `GET /api/wallet/:address/loans` |
| `walletPositions(wallet)` | `GET /api/wallet/:address/positions` |
| `position(id)` | `GET /api/positions/:id` |
| `cap(id)` | `GET /api/caps/:id` |
| `quoteLock({ market, term, wallet \| notional })` | `GET /api/quote/lock` |
| `quoteEarn({ market, term, amount })` | `GET /api/quote/earn` |
| `quoteCap({ market, term, notional, strike })` | `GET /api/quote/cap` |
| `vaults()`, `vault(address)`, `vaultHistory(address, from)` | `GET /api/vaults...` |
| `burns()` | `GET /api/burns` |
| `health()`, `uptime(hours)`, `keepers()` | `GET /api/health`, `/api/uptime`, `/api/keepers` |
| `contracts()` | `GET /api/contracts` (cached) |

`term` is 7, 30, 90 or 180 (days) or the same in seconds; any other term throws a `RangeError` before anything is
asked of the engine.

## Direct chain reads (no engine)

- `annum.readRate(marketId)` / `readRate(client, marketId)`: a market's real rate now: Morpho's state with interest
  accrued to the block, both indices, borrow and supply rate now, utilization.
- `annum.readLoans(wallet, markets)` / `readLoans(client, wallet, markets)`: a wallet's loans (debt now, collateral,
  rate now) on the given markets.
- `readParams(client, marketId)`: a market's parameters from Morpho.

## Unsigned transactions

Each returns `Tx[]` (`{ chainId: 4663, to, data, value, description }`) to send in order; an approval comes first only
when the wallet's allowance is short.

| Call | Does |
| --- | --- |
| `prepareLock({ pool, notional, margin, maxFee, limitRate, wallet, autoRoll?, rollLimit?, lossLimit?, deadline? })` | lock a Morpho loan's rate (payer swap on the borrow rate, linked to the wallet's loan) |
| `prepareSwap({ ...same, payFixed, linkLoan? })` | any swap, either direction |
| `prepareEarn({ pool, amount, minRate, wallet, autoRoll?, rollLimit? })` | one deposit into Morpho with its rate locked |
| `prepareCap({ pool, notional, strike, maxCost, wallet })` | buy a rate cap |
| `prepareOrder({ pool, kind (0 swap, 1 earn), payFixed, notional, margin, maxFee, limitRate, tip, expiry, wallet, ... })` | a limit order |
| `prepareCancelOrder(id)` | cancel it |
| `prepareClose(id, limitRate, to)` | close at the market (an earn position's early exit) |
| `prepareSettle(id)` | settle from maturity (anyone) |
| `prepareAddMargin(id, amount, wallet, token?)`, `prepareWithdrawMargin(id, amount, to, token?)` | margin in and out (USDG or a stock token) |
| `prepareSettings(id, autoRoll, rollLimit, lossLimit)` | renewal and loss limit |
| `prepareClaim(to, token?)`, `prepareClaimCap(to)` | claim what settlements, stops, liquidations and caps credited |
| `prepareVaultDeposit(vault, amount, wallet)`, `prepareVaultRedeem(vault, shares, wallet)` | liquidity vaults |

`annum.poolId(market, side, term)` / `poolId(market, side, term)` gives a pool's id (`keccak256(abi.encode(market,
side, term))`).

## Arithmetic (exact, matches the contracts)

- Morpho: `marketId`, `accrue`, `borrowIndex`, `supplyIndex`, `utilization`, `supplyRate`, `perYear`, `debtOf`,
  `depositOf`, `realizedRate`, `wTaylorCompounded`, `toSharesDown/Up`, `toAssetsDown/Up`.
- The average Annum prices against: `timeAveragedRate(observations, now, indexNow, window?)`, `DEFAULT_WINDOW`.
- Terms and margin: `TERM_DAYS` (7, 30, 90, 180), `TERMS` (the same in seconds), `termDays` (checks a term), `SIDE`,
  `poolId`, `initialMargin`, `maintenanceMargin`, `feeFor`, `interestFor`, `earnAtEnd`, `DEFAULT_RULES`.
- Caps: `capRate`, `capPrice`, `capPayout`, `CAP_BAND`, `DEFAULT_CAP_VOL`, and the pieces `cdf`, `pdf`, `expNeg`,
  `averageSpread`, `callOnAverage`.
- Text: `formatUsdg`, `parseUsdg`, `formatRate`, `parseRate`, `formatFixed`, `parseFixed`.
- Addresses: `normalizeAddress`, `sameAddress` (case-insensitive), `isAddress`.

## Constants and ABIs

`CHAIN_ID` (4663), `robinhoodChain` (a viem chain), `ADD_CHAIN_PARAMS` (for `wallet_addEthereumChain`), `PUBLIC_RPC`,
`EXPLORER`, `MORPHO` (Morpho's address and its rate model), `MORPHO_FIRST_BLOCK`, `USDG`, `USDG_DECIMALS`,
`MARGIN_TOKENS` (NVDA, TSLA, SPY with their feeds), `FEED_USDG_USD`. ABIs: `MorphoAbi`, `IrmAbi`, `Erc20Abi`,
`FeedAbi`, and every Annum contract's (`RateOracleAbi`, `RatePoolsAbi`, `AnnumSwapsAbi`, `AnnumPositionsAbi`,
`MarginAssetsAbi`, `AnnumLensAbi`, `AnnumCapsAbi`, `AnnumOrdersAbi`, `AnnumRateFeedAbi`, `AnnumVaultAbi`,
`AnnumTimelockAbi`, `AnnumSplitterAbi`, `AnnumBurnPotAbi`, all in `ANNUM_ABIS`), generated from the Foundry build by
`scripts/sync-abis.mjs`.
