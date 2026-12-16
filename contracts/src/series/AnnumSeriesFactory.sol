// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";
import {AnnumAuth} from "../governance/AnnumAuth.sol";
import {RateOracle} from "../RateOracle.sol";
import {SeriesCalendar} from "../libraries/SeriesCalendar.sol";
import {IMorpho, MarketParams} from "../interfaces/IMorpho.sol";
import {AnnumSeries, ISeriesPause} from "./AnnumSeries.sol";
import {AnnumImpliedRate, AnnumSeriesRateFeed} from "./AnnumImpliedRate.sol";

/// @title AnnumSeriesFactory
/// @notice The register of every Principal and Yield series, and the only way one is made. The dates are the rule in
///         SeriesCalendar: the end of each of the next three months and of each of the next four quarters, at
///         00:00:00 UTC on the first day of the following month. Anyone may create a scheduled series on a listed
///         market once its date is in that window (Annum's keeper does it as soon as one is due); no other date can be
///         created. Each series gets its implied fixed rate feed (AnnumSeriesRateFeed) in the same call. A series'
///         address depends only on its market and maturity (CREATE2), so it can be known before it exists.
///
///         The timelock lists a market (one RateOracle already lists, so it lends USDG on an enabled rate model) or
///         stops new series on it; series that exist run to the end either way. The guardian can pause new splits on
///         one market, or on every market at once (market id zero), and lift its pause. Nothing here can touch a
///         series' deposits, change a series, or stop a recombine, redeem, claim or transfer.
contract AnnumSeriesFactory is AnnumAuth, ISeriesPause {
    IMorpho public immutable morpho;
    RateOracle public immutable oracle;
    AnnumImpliedRate public immutable implied;
    /// @notice Holds the series' code (it would not fit in this contract) and deploys only for this factory.
    AnnumSeriesDeployer public immutable deployer;

    struct MarketInfo {
        bool listed;
        bool known;
        string tag;
        MarketParams params;
    }

    mapping(bytes32 market => MarketInfo) internal _markets;
    bytes32[] public markets;
    mapping(bytes32 market => bool) public paused;
    mapping(bytes32 market => mapping(uint256 maturity => address)) public seriesOf;
    mapping(address series => address) public feedOf;
    address[] public allSeries;

    event MarketListed(bytes32 indexed market, string tag);
    event MarketDelisted(bytes32 indexed market);
    event PausedSet(bytes32 indexed market, bool paused);
    event SeriesCreated(address indexed series, bytes32 indexed market, uint256 indexed maturity, bool quarterly, address principal, address feed, address creator);

    error NotListed(bytes32 market);
    error NotScheduled(uint256 maturity);
    error Exists(address series);
    error BadTag();

    constructor(address owner_, address guardian_, IMorpho morpho_, RateOracle oracle_, AnnumImpliedRate implied_) AnnumAuth(owner_, guardian_) {
        if (address(morpho_) == address(0) || address(oracle_) == address(0) || address(implied_) == address(0)) revert ZeroAddress();
        morpho = morpho_;
        oracle = oracle_;
        implied = implied_;
        deployer = new AnnumSeriesDeployer(morpho_, implied_);
    }

    // ---------- the timelock and the guardian ----------

    /// @notice List a market for series. RateOracle must list it (it checked the parameters, USDG and the rate model).
    ///         `tag` names it in token names: 1 to 16 letters, digits or dashes (the collateral's symbol, say).
    function listMarket(bytes32 market, string calldata tag) external onlyOwner {
        if (!oracle.isListed(market)) revert NotListed(market);
        bytes memory b = bytes(tag);
        if (b.length == 0 || b.length > 16) revert BadTag();
        for (uint256 i; i < b.length; i++) {
            bytes1 c = b[i];
            if (!((c >= "0" && c <= "9") || (c >= "A" && c <= "Z") || (c >= "a" && c <= "z") || c == "-")) revert BadTag();
        }
        MarketInfo storage m = _markets[market];
        if (!m.known) markets.push(market);
        m.known = true;
        m.listed = true;
        m.tag = tag;
        m.params = oracle.params(market);
        emit MarketListed(market, tag);
    }

    /// @notice No new series on `market`; the ones that exist run to maturity as before.
    function delistMarket(bytes32 market) external onlyOwner {
        if (!_markets[market].listed) revert NotListed(market);
        _markets[market].listed = false;
        emit MarketDelisted(market);
    }

    /// @notice Pause or resume new splits on a market's series; market id zero is every market.
    function setPaused(bytes32 market, bool p) external onlyGuardian {
        paused[market] = p;
        emit PausedSet(market, p);
    }

    function isPaused(bytes32 market) external view returns (bool) {
        return paused[market] || paused[bytes32(0)];
    }

    // ---------- series ----------

    /// @notice Create the series of `market` maturing at `maturity`, which must be in the schedule now. Anyone.
    function create(bytes32 market, uint256 maturity) external returns (address series) {
        MarketInfo storage m = _markets[market];
        if (!m.listed) revert NotListed(market);
        if (!SeriesCalendar.isScheduled(maturity, block.timestamp)) revert NotScheduled(maturity);
        if (seriesOf[market][maturity] != address(0)) revert Exists(seriesOf[market][maturity]);
        string memory label = string.concat(m.tag, " market, ", _date(maturity));
        string memory code = string.concat(m.tag, "-", _code(maturity));
        address feed;
        (series, feed) = deployer.deploy(
            market, m.params, maturity,
            [string.concat("Annum Yield, ", label), string.concat("YT-", code), string.concat("Annum Principal, ", label), string.concat("PT-", code), string.concat("Annum implied fixed rate, ", label)]
        );
        seriesOf[market][maturity] = series;
        feedOf[series] = feed;
        allSeries.push(series);
        emit SeriesCreated(series, market, maturity, SeriesCalendar.isQuarterEnd(maturity), address(AnnumSeries(series).principal()), feed, msg.sender);
    }

    // ---------- views ----------

    /// @notice Every maturity that may exist now, earliest first.
    function schedule() public view returns (uint256[] memory) {
        return SeriesCalendar.schedule(block.timestamp);
    }

    /// @notice The earliest scheduled maturity of `market` with no series yet (zero when every one exists or the market
    ///         is not listed): what the keeper creates next.
    function nextDue(bytes32 market) external view returns (uint256) {
        if (!_markets[market].listed) return 0;
        uint256[] memory s = schedule();
        for (uint256 i; i < s.length; i++) if (seriesOf[market][s[i]] == address(0)) return s[i];
        return 0;
    }

    function isScheduled(uint256 maturity) external view returns (bool) {
        return SeriesCalendar.isScheduled(maturity, block.timestamp);
    }

    /// @notice Whether a maturity is the end of a quarter (a quarterly series) rather than of another month.
    function isQuarterly(uint256 maturity) external pure returns (bool) {
        return SeriesCalendar.isQuarterEnd(maturity);
    }

    function seriesCount() external view returns (uint256) {
        return allSeries.length;
    }

    function seriesList() external view returns (address[] memory) {
        return allSeries;
    }

    function marketCount() external view returns (uint256) {
        return markets.length;
    }

    function isListed(bytes32 market) external view returns (bool) {
        return _markets[market].listed;
    }

    function tagOf(bytes32 market) external view returns (string memory) {
        return _markets[market].tag;
    }

    // ---------- names ----------

    /// @dev The last day of the month that ends at `maturity`: "31 Jan 2027".
    function _date(uint256 maturity) internal pure returns (string memory) {
        (uint256 y, uint256 mo, uint256 d) = SeriesCalendar.civil(maturity - 1);
        return string.concat(Strings.toString(d), " ", _month(mo, false), " ", Strings.toString(y));
    }

    /// @dev "31JAN2027".
    function _code(uint256 maturity) internal pure returns (string memory) {
        (uint256 y, uint256 mo, uint256 d) = SeriesCalendar.civil(maturity - 1);
        return string.concat(Strings.toString(d), _month(mo, true), Strings.toString(y));
    }

    function _month(uint256 m, bool upper) internal pure returns (string memory) {
        bytes memory all = upper ? bytes("JANFEBMARAPRMAYJUNJULAUGSEPOCTNOVDEC") : bytes("JanFebMarAprMayJunJulAugSepOctNovDec");
        bytes memory out = new bytes(3);
        for (uint256 i; i < 3; i++) out[i] = all[(m - 1) * 3 + i];
        return string(out);
    }
}

/// @title AnnumSeriesDeployer
/// @notice Created by the series factory in its constructor; deploys a series (CREATE2 on its market and maturity) and
///         its rate feed when, and only when, the factory asks. It exists because a series' code does not fit inside
///         the factory's own. No owner, no state.
contract AnnumSeriesDeployer {
    address public immutable factory;
    IMorpho public immutable morpho;
    AnnumImpliedRate public immutable implied;

    error NotFactory();

    constructor(IMorpho morpho_, AnnumImpliedRate implied_) {
        factory = msg.sender;
        morpho = morpho_;
        implied = implied_;
    }

    /// @param names the Yield token's name and symbol, the Principal token's name and symbol, the feed's description
    function deploy(bytes32 market, MarketParams calldata p, uint256 maturity, string[5] calldata names) external returns (address series, address feed) {
        if (msg.sender != factory) revert NotFactory();
        series = address(new AnnumSeries{salt: keccak256(abi.encode(market, maturity))}(ISeriesPause(factory), morpho, market, p, maturity, names[0], names[1], names[2], names[3]));
        feed = address(new AnnumSeriesRateFeed(implied, series, names[4]));
    }
}
