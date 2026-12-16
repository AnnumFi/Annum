# Principal and Yield

Phase one of the roadmap. Any USDG deposit in a listed Morpho market can be split into two tokens: **Principal**,
redeemed for one USDG a unit at maturity, and **Yield**, which collects all of Morpho's floating interest on the same
amount until then. Recombined, the two are the deposit again. Contracts in `contracts/src/series`, the date rule in
`contracts/src/libraries/SeriesCalendar.sol`.

| Contract | What it does | Owner |
| --- | --- | --- |
| `AnnumSeriesFactory` | The register of every series; creates a series (and its rate feed) on a date the rule allows; lists markets; the pause | timelock |
| `AnnumSeriesDeployer` | Holds the series' code (it does not fit in the factory) and deploys only for the factory | none |
| `AnnumSeries` | One maturity on one market: the deposit, the accounting, and the Yield token itself (ERC-20, 6 decimals) | none |
| `AnnumPrincipal` | The series' Principal token (ERC-20, 6 decimals); only its series mints and burns | none |
| `AnnumImpliedRate` | The implied fixed rate of any series, from the supply pools or Morpho's average | none |
| `AnnumSeriesRateFeed` | One series' implied rate as an AggregatorV3 feed | none |

## The deposit underneath

A series holds a **Morpho supply position** in its market directly, the same way an earn position does
(`AnnumSwaps.openEarn`): `split` supplies the USDG to Morpho on behalf of the series, and every amount leaves through
Morpho's `withdraw`. Three wrappers were considered:

- **Annum's ERC-4626 vaults** (`AnnumVault`) are liquidity vaults over the rate pools. Their share price moves with pool
  fees and the pools' side of every swap, which can be a loss. Splitting them would split pool results, not Morpho
  interest, so they are the wrong thing to split.
- **A MetaMorpho USDG vault** would spread a deposit over several markets under a curator's allocation, with the
  curator's fee and caps. None is listed in Annum's verified addresses for Robinhood Chain (docs/ADDRESSES.md), and a
  curator would be a trust Annum does not have today.
- **A direct Morpho supply position** earns exactly a market's supply index, the index every Annum swap already
  settles on and the fork tests already check against Morpho's own. No curator, no extra fee, no new trust. Chosen.

A series exists per market and maturity. The factory lists only markets `RateOracle` lists (so their parameters are
already checked: they hash to their id, lend USDG and use a rate model Morpho enabled).

## The accounting

Let `I` be Morpho's supply index (the price of one supply share, with interest accrued to the block, scaled so it
starts near 1e18; MorphoMath). The series counts in Morpho **shares**, never in balances.

- **Split** `assets` USDG: Morpho mints `s` shares for it. The series mints `p = floor(s × I / 1e24)` of Principal and
  of Yield, never more than `assets` (so at most a unit or two less, Morpho's rounding).
- **Principal reserve**: the series keeps `P × 1e24 / I` shares for the `P` units of Principal outstanding. As `I`
  grows, fewer shares cover the same USDG, and the shares released are Yield's interest.
- **Yield interest**: a holder whose index was `u` is owed `y × (1/u − 1/I) × 1e24` shares at index `I`, worth exactly
  `y × (I/u − 1)` USDG, the interest a deposit of `y` would have earned in Morpho. Summed over every holder and every
  moment, this telescopes to exactly the shares the Principal reserve releases, so

  ```
  shares held  ≥  ceil(Principal × 1e24 / I)  +  interest settled  +  interest still accruing
  ```

  holds after every action. Every division rounds toward the series. The fuzz tests check the inequality after every
  step of random sequences, and that once everyone has left only rounding dust remains.
- **Settlement on transfer**: every change of a Yield balance (split, transfer, recombine) first settles the sender's
  and the receiver's interest at the index now (`_update`). A transfer moves only interest still to come; what the
  sender earned stays the sender's, claimable any time.
- **Claim**: `claim(to)` pays the caller's settled and accruing interest in USDG (a Morpho withdrawal of those shares).

### The index the series counts with

- **High-water mark.** Morpho rounds a repay up, so its supply index can fall by one unit over the total supplied. The
  series counts with the highest index it has seen (`peakIndex`), so interest is never counted twice.
- **A real loss.** If Morpho writes off bad debt, the index falls for real. The series keeps counting with its
  high-water mark, so nothing is paid as interest until the index is back above it, and Principal redeems the shares it
  is owed, which are then worth less: the loss is the depositor's, exactly as in Morpho. New splits stop
  (`LossOutstanding`) while Morpho's index is more than a billionth below the mark, so a new depositor never buys into
  an old loss.
- **Rate model down.** If Morpho's rate model does not answer, the index is the one Morpho last stored (no interest is
  counted for the time since, and the high-water mark keeps it from being counted twice later). Moving Yield never
  waits on it.

### Maturity

A series' maturity is the end of a month: 00:00:00 UTC on the first day of the next month. Splits stop at maturity.
The index at maturity is fixed by the first action at or after maturity (`checkpoint`, which the keeper calls within a
minute). If nothing touched the series for a while before, the index at the maturity second is placed on the straight
line between the last index the series saw and the index now, so the time after maturity is shared fairly between
Yield and Principal however late the first action is. On the real chain Morpho accrues every few seconds, so the line
is the index to a few millionths at worst.

- **Principal** redeems from maturity (`redeem(amount, to)`) for `amount × 1e24 / I_maturity` shares, one USDG a unit
  at maturity to a unit or two of rounding.
- **Interest after maturity belongs to Principal.** The reserve's shares stay in Morpho until redeemed and keep
  earning, so a unit of Principal redeemed later is worth more than one USDG. Yield stops at maturity; its settled
  interest is in shares too, so unclaimed interest keeps growing with Morpho like any deposit. There is no fee and no
  treasury.
- **Recombine** works before and after maturity: equal Principal and Yield back to USDG, plus all the caller's unclaimed
  interest.

### Pause, donations, reentrancy

- The guardian pauses **new splits** on one market (`factory.setPaused(market, true)`) or on every market (market id
  zero), and lifts it. Recombine, redeem, claim and transfers never stop; the owner (the timelock) can do anything the
  guardian can.
- **Donations change nothing.** The series counts its own shares (`totalShares`); USDG sent to it, or a Morpho supply
  made on its behalf, is ignored. Morpho's index counts Morpho's books, not its balance, so a donation to Morpho does
  not move the index either. A split mints against Morpho's index, never against the series' own share price, so the
  first-depositor inflation attack has nothing to work on (a test makes a tiny split, donates and supplies on the
  series' behalf, and checks the next split and every exit).
- Every action that moves value is `nonReentrant`, and Morpho is called with no callback data. A test arms a USDG that
  calls back into the series on every transfer and checks each way back in is refused.

### What can make an exit wait

Recombine, redeem and claim withdraw from Morpho. If the market is fully borrowed at that moment, they wait until it
has unborrowed USDG again, and in the meantime both halves keep earning as before. The same is true of a Morpho deposit
held directly.

## Maturity series: the rule

`SeriesCalendar` decides the dates; nobody picks one. At any moment the dates that may exist are:

- the end of each of the next **three months**, and
- the end of each of the next **four quarters** (March, June, September, December),

one series where the two meet. On 16 December 2026 that is the ends of December, January, February, March, June and
September: six dates, four of them quarter-ends (the ends of December and March are both). A month-end enters the
schedule about three months ahead (the end of February from 1 December) and a quarter-end a year ahead (the end of
December 2027 from 1 January 2027). Once a date is in the schedule anyone may call `factory.create(market, maturity)`;
no other date can be created. `nextDue(market)` gives the earliest scheduled date
with no series yet, which is what the keeper creates. A series' address depends only on its market and maturity
(CREATE2 from the deployer), and its tokens are named after the last day of its month: `PT-USDe-31JAN2027`,
`YT-USDe-31JAN2027`.

## The implied fixed rate

Annum has no market where Principal or Yield trade yet (that is phase two), so there is no market price to read. What
is on chain is Annum's own fixed rate for Morpho's supply rate: the supply-side rate pools, whose mid is the rate an
earn position locks (before its fee) for 7, 30, 90 and 180 days. `AnnumImpliedRate.rateOf(series)` answers a yearly rate
(18 decimals, simple, 365 days), where it came from, and whether it is ready:

| Source | When | The rate |
| --- | --- | --- |
| `POOLS` (1) | both supply pools around the time left have a price | their mids on a straight line by the time left (the 7 day mid below 7 days, the 180 day mid above 180) |
| `NEAREST_POOL` (2) | only one of the two has a price | that pool's mid |
| `MORPHO_AVERAGE` (3) | neither has a price (no liquidity yet) | Morpho's 6 hour time-averaged supply rate for the market (`RateOracle.twar`), the rate a pool with no imbalance would quote |
| `NONE` (0) | no pool price and no average ready, or the series has matured | not ready; the feed reverts |

A pool's mid is Morpho's 6 hour average moved by the pool's imbalance (what fixed-rate traders are doing), so the
implied rate is the expected average supply rate to maturity as Annum's pools price it. With the rate `r` and `t`
seconds left, a unit of Principal is worth `1 / (1 + r × t / 365 days)` USDG today and a unit of Yield the rest
(`valueOf`). These are values at that rate, never a price anyone paid. While no pool on a market has liquidity
(the case for every market on 16 December 2026), the implied rate is Morpho's 6 hour average supply rate, and the
engine, the SDK, the MCP server and the site all say so with the source.

Every series gets an `AnnumSeriesRateFeed` when it is created: `latestRoundData()`, `latestAnswer()`, `decimals()`
(18), `description()` ("Annum implied fixed rate, USDe market, 31 Jan 2027"), `source()`. Like `AnnumRateFeed`, it is
computed in the block it is read (`updatedAt` is that block's time), keeps no history (`getRoundData` reverts
`NoHistory`) and reverts `NotReady` rather than answer a number that is not a rate.

## Governance

| Who | Can |
| --- | --- |
| Timelock (48 hours) | `listMarket(market, tag)` (a market RateOracle lists), `delistMarket` (no new series there; existing ones run on), `setGuardian`, pause like the guardian |
| Guardian | `setPaused(market, bool)`, market zero for every market: new splits only |
| Anyone | `create(market, maturity)` for a scheduled date; `checkpoint()` on any series |
| Nobody | change a series, its dates, its accounting or its deposit; stop an exit |

The deploy (`contracts/deploy/series.sh`, `script/Series.s.sol:DeploySeries`) deploys the implied rate and the
factory, lists every market RateOracle lists, and hands the factory to the timelock; the admin accepts with
`deploy/accept.sh`, which now includes the factory. No series is created by the deploy; the keeper creates each one
when it is due.

## Tests

- `test/Series.t.sol`: the split, interest, claim, transfer, recombine, redeem at face value, interest after maturity,
  the maturity index on the line, the pause, a Morpho loss, the rate model down.
- `test/SeriesFactory.t.sol`: the calendar against dates worked out by hand and fuzzed; listing, the rule, names, feeds,
  CREATE2; the implied rate from the pools on a line, the nearest pool, Morpho's average, at maturity, and values.
- `test/SeriesFuzz.t.sol`: random sequences, always backed, nobody overpaid, only dust at the end; split and recombine
  never gains; redeem at maturity is face value.
- `test/SeriesAttack.t.sol`: donations and the inflation attack; reentrancy through a token that calls back.
- `test/fork/SeriesFork.t.sol`: a real deposit in the USDe market, real interest, claim, recombine and redeem; the
  implied rate on the real pools and on a market with none; the deploy script after the core deploy script.
