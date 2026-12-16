// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {RatePools} from "../RatePools.sol";
import {RateOracle} from "../RateOracle.sol";

interface ISeriesTerms {
    function market() external view returns (bytes32);
    function maturity() external view returns (uint256);
}

/// @title AnnumImpliedRate
/// @notice The implied fixed rate of a Principal and Yield series, from what is on chain today. Annum has no market
///         where Principal or Yield trade yet, so this is not a market price. It is the fixed rate Annum's own pools
///         put on Morpho's supply rate for the time the series has left:
///
///           POOLS            the mids of the market's supply-side rate pools (7, 30, 90 and 180 days) for the two
///                            terms around the time left, on a straight line between them (the 7 day mid below 7 days,
///                            the 180 day mid above 180). A pool's mid is the rate an earn position on that pool locks
///                            before its fee: Morpho's 6 hour average supply rate moved by the pool's imbalance.
///           NEAREST_POOL     one of the two has no price (no liquidity yet): the one that has.
///           MORPHO_AVERAGE   neither has: Morpho's own 6 hour time-averaged supply rate for the market
///                            (RateOracle.twar). That is the recent floating rate, the rate a pool with no imbalance
///                            would quote, not a rate anyone can lock.
///           NONE             no pool price and no average ready, or the series has matured: not ready.
///
///         A yearly rate with 18 decimals (5% = 5e16), simple, 365 days, computed in the block it is read. With it a
///         unit of Principal is worth 1 / (1 + rate * time left / 365 days) USDG today and a unit of Yield the rest of
///         one USDG (`valueOf`), at that rate and nothing else. No owner, no settings.
contract AnnumImpliedRate {
    uint256 internal constant WAD = 1e18;
    uint256 internal constant YEAR = 365 days;
    uint8 internal constant SUPPLY = 1;

    uint8 public constant NONE = 0;
    uint8 public constant POOLS = 1;
    uint8 public constant NEAREST_POOL = 2;
    uint8 public constant MORPHO_AVERAGE = 3;

    RatePools public immutable pools;
    RateOracle public immutable oracle;

    constructor(RatePools pools_, RateOracle oracle_) {
        pools = pools_;
        oracle = oracle_;
    }

    function _terms() internal pure returns (uint32[4] memory) {
        return [uint32(7 days), 30 days, 90 days, 180 days];
    }

    /// @dev A supply pool's mid, or not ready when the pool does not exist or has no price.
    function _mid(bytes32 market, uint32 term) internal view returns (uint256 rate, bool ready) {
        try pools.mid(pools.poolId(market, SUPPLY, term)) returns (uint256 r, bool ok) {
            return (r, ok);
        } catch {
            return (0, false);
        }
    }

    /// @notice The implied fixed rate for `market` until `maturity`, where it came from, and whether it is ready.
    function rateFor(bytes32 market, uint256 maturity) public view returns (uint256 rate, uint8 source, bool ready) {
        if (block.timestamp >= maturity) return (0, NONE, false);
        uint256 left = maturity - block.timestamp;
        uint32[4] memory t = _terms();
        (uint32 lo, uint32 hi) = (t[0], t[0]);
        if (left >= t[3]) (lo, hi) = (t[3], t[3]);
        else if (left > t[0]) {
            for (uint256 i; i < 3; i++) {
                if (left >= t[i] && left < t[i + 1]) (lo, hi) = (t[i], t[i + 1]);
            }
        }
        (uint256 rLo, bool okLo) = _mid(market, lo);
        (uint256 rHi, bool okHi) = lo == hi ? (rLo, okLo) : _mid(market, hi);
        if (okLo && okHi) {
            if (lo == hi) return (rLo, POOLS, true);
            uint256 w = left - lo;
            uint256 span = hi - lo;
            rate = rHi >= rLo ? rLo + Math.mulDiv(rHi - rLo, w, span) : rLo - Math.mulDiv(rLo - rHi, w, span);
            return (rate, POOLS, true);
        }
        if (okLo) return (rLo, NEAREST_POOL, true);
        if (okHi) return (rHi, NEAREST_POOL, true);
        try oracle.twar(market, SUPPLY) returns (uint256 apr, uint256, bool ok) {
            if (ok) return (apr, MORPHO_AVERAGE, true);
        } catch {}
        return (0, NONE, false);
    }

    /// @notice The implied fixed rate of a series.
    function rateOf(address series) public view returns (uint256 rate, uint8 source, bool ready) {
        return rateFor(ISeriesTerms(series).market(), ISeriesTerms(series).maturity());
    }

    /// @notice What `amount` of Principal and of Yield of a series are worth today at its implied rate, in USDG units:
    ///         Principal is the amount discounted at the rate for the time left, Yield the rest. At and after maturity
    ///         Principal is the amount and Yield nothing more (its interest so far is claimed separately).
    function valueOf(address series, uint256 amount) external view returns (uint256 principalValue, uint256 yieldValue, uint256 rate, bool ready) {
        uint256 m = ISeriesTerms(series).maturity();
        if (block.timestamp >= m) return (amount, 0, 0, true);
        (rate,, ready) = rateOf(series);
        if (!ready) return (0, 0, 0, false);
        principalValue = Math.mulDiv(amount, WAD * YEAR, WAD * YEAR + rate * (m - block.timestamp));
        yieldValue = amount - principalValue;
    }
}

/// @title AnnumSeriesRateFeed
/// @notice One series' implied fixed rate (AnnumImpliedRate) as an on-chain feed, in Chainlink's AggregatorV3 shape
///         like AnnumRateFeed: a yearly rate with 18 decimals, computed in the block it is read, so `updatedAt` is that
///         block's time and there is no history. Reading it reverts while the rate is not ready or once the series has
///         matured, so a consumer never acts on a number that is not a rate. No owner.
contract AnnumSeriesRateFeed {
    AnnumImpliedRate public immutable implied;
    address public immutable series;
    string public description;
    uint8 public constant decimals = 18;
    uint256 public constant version = 1;

    error NotReady();
    error NoHistory();

    constructor(AnnumImpliedRate implied_, address series_, string memory description_) {
        implied = implied_;
        series = series_;
        description = description_;
    }

    function latestRoundData() external view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound) {
        (uint256 rate,, bool ready) = implied.rateOf(series);
        if (!ready) revert NotReady();
        roundId = uint80(block.timestamp);
        return (roundId, int256(rate), block.timestamp, block.timestamp, roundId);
    }

    function latestAnswer() external view returns (int256) {
        (uint256 rate,, bool ready) = implied.rateOf(series);
        if (!ready) revert NotReady();
        return int256(rate);
    }

    /// @notice Where the answer comes from now (AnnumImpliedRate's sources).
    function source() external view returns (uint8 s) {
        (, s,) = implied.rateOf(series);
    }

    function getRoundData(uint80) external pure returns (uint80, int256, uint256, uint256, uint80) {
        revert NoHistory();
    }
}
