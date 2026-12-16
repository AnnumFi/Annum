// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {SeriesSetup} from "./utils/SeriesSetup.sol";
import {AnnumSeries} from "../src/series/AnnumSeries.sol";
import {AnnumSeriesFactory} from "../src/series/AnnumSeriesFactory.sol";
import {AnnumImpliedRate, AnnumSeriesRateFeed} from "../src/series/AnnumImpliedRate.sol";
import {RatePools} from "../src/RatePools.sol";
import {AnnumAuth} from "../src/governance/AnnumAuth.sol";
import {SeriesCalendar} from "../src/libraries/SeriesCalendar.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// @notice The calendar's dates, checked against dates worked out by hand, and fuzzed.
contract SeriesCalendarTest is Test {
    uint256 constant DEC_16_2026 = 1_797_379_200;
    uint256 constant JAN_1_2027 = 1_798_761_600;
    uint256 constant FEB_1_2027 = 1_801_440_000;
    uint256 constant MAR_1_2027 = 1_803_859_200;
    uint256 constant APR_1_2027 = 1_806_537_600;
    uint256 constant JUL_1_2027 = 1_814_400_000;
    uint256 constant OCT_1_2027 = 1_822_348_800;
    uint256 constant JAN_1_2028 = 1_830_297_600;
    uint256 constant FEB_29_2028 = 1_835_395_200;
    uint256 constant MAR_1_2028 = 1_835_481_600;

    function test_theScheduleOnTheSixteenthOfDecember2026() public pure {
        uint256[] memory s = SeriesCalendar.schedule(DEC_16_2026 + 13 hours);
        // three month-ends (December, January, February) and four quarter-ends (December, March, June, September)
        assertEq(s.length, 6);
        assertEq(s[0], JAN_1_2027);
        assertEq(s[1], FEB_1_2027);
        assertEq(s[2], MAR_1_2027);
        assertEq(s[3], APR_1_2027);
        assertEq(s[4], JUL_1_2027);
        assertEq(s[5], OCT_1_2027);
    }

    function test_monthEndsAndQuarterEnds() public pure {
        assertTrue(SeriesCalendar.isMonthEnd(JAN_1_2027));
        assertTrue(SeriesCalendar.isQuarterEnd(JAN_1_2027), "the end of December ends a quarter");
        assertFalse(SeriesCalendar.isQuarterEnd(FEB_1_2027));
        assertTrue(SeriesCalendar.isQuarterEnd(APR_1_2027));
        assertFalse(SeriesCalendar.isMonthEnd(JAN_1_2027 + 1));
        assertFalse(SeriesCalendar.isMonthEnd(FEB_29_2028), "a leap day is not a month-end");
        assertTrue(SeriesCalendar.isMonthEnd(MAR_1_2028));
        assertEq(SeriesCalendar.monthEndAfter(FEB_29_2028, 1), MAR_1_2028, "February 2028 has 29 days");
        assertEq(SeriesCalendar.quarterEndAfter(JAN_1_2028 - 1, 1), JAN_1_2028);
        assertEq(SeriesCalendar.quarterEndAfter(JAN_1_2028, 1), SeriesCalendar.monthStart(2028, 4), "a quarter-end is never the moment itself");
        (uint256 y, uint256 m, uint256 d) = SeriesCalendar.civil(MAR_1_2028 - 1);
        assertEq(y * 10_000 + m * 100 + d, 20_280_229);
    }

    function test_isScheduledOnlyInsideTheWindow() public pure {
        uint256 now_ = DEC_16_2026;
        assertTrue(SeriesCalendar.isScheduled(MAR_1_2027, now_));
        assertTrue(SeriesCalendar.isScheduled(OCT_1_2027, now_));
        assertFalse(SeriesCalendar.isScheduled(MAY_1(), now_), "the end of April is a fourth month out and not a quarter-end");
        assertFalse(SeriesCalendar.isScheduled(JAN_1_2028, now_), "a fifth quarter out");
        assertFalse(SeriesCalendar.isScheduled(JAN_1_2027 + 1 days, now_), "not a month-end");
        assertFalse(SeriesCalendar.isScheduled(DEC_16_2026 - 15 days, now_), "in the past");
    }

    function MAY_1() internal pure returns (uint256) {
        return SeriesCalendar.monthStart(2027, 5);
    }

    function testFuzz_civilRoundTrips(uint256 ts) public pure {
        ts = bound(ts, 0, 4_102_444_800); // 1970 to 2100
        (uint256 y, uint256 m, uint256 d) = SeriesCalendar.civil(ts);
        assertEq(SeriesCalendar.daysFromCivil(y, m, d), ts / 1 days);
        assertTrue(m >= 1 && m <= 12 && d >= 1 && d <= 31);
    }

    function testFuzz_scheduleIsTheNextMonthAndQuarterEnds(uint256 ts) public pure {
        ts = bound(ts, 1_700_000_000, 4_000_000_000);
        uint256[] memory s = SeriesCalendar.schedule(ts);
        assertTrue(s.length >= 5 && s.length <= 7);
        // the first is the end of the current month: after ts, and less than 32 days away
        assertGt(s[0], ts);
        assertLe(s[0] - ts, 31 days);
        uint256 quarters;
        for (uint256 i; i < s.length; i++) {
            assertTrue(SeriesCalendar.isMonthEnd(s[i]));
            assertTrue(SeriesCalendar.isScheduled(s[i], ts));
            if (i > 0) assertGt(s[i], s[i - 1]);
            if (SeriesCalendar.isQuarterEnd(s[i])) quarters++;
        }
        assertEq(quarters, 4);
        assertLe(s[s.length - 1] - ts, 366 days, "never more than a year out");
    }
}

/// @notice The factory: listing, the rule for dates, who can create, names, feeds, the pause.
contract SeriesFactoryTest is SeriesSetup {
    function setUp() public {
        _setupSeries();
    }

    function test_onlyTheOwnerListsAndOnlyMarketsTheOracleLists() public {
        vm.expectRevert(AnnumAuth.NotOwner.selector);
        factory.listMarket(mid, "X");
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(AnnumSeriesFactory.NotListed.selector, bytes32(uint256(7))));
        factory.listMarket(bytes32(uint256(7)), "X");
        vm.startPrank(owner);
        vm.expectRevert(AnnumSeriesFactory.BadTag.selector);
        factory.listMarket(mid, "");
        vm.expectRevert(AnnumSeriesFactory.BadTag.selector);
        factory.listMarket(mid, "has space");
        vm.expectRevert(AnnumSeriesFactory.BadTag.selector);
        factory.listMarket(mid, "seventeen-letters");
        factory.listMarket(mid, "COLL-2");
        vm.stopPrank();
        assertEq(factory.marketCount(), 1, "listed once");
        assertEq(factory.tagOf(mid), "COLL-2");
    }

    function test_anyoneCreatesEveryScheduledSeriesAndNothingElse() public {
        uint256[] memory s = factory.schedule();
        assertEq(s.length, 6);
        assertEq(factory.seriesOf(mid, s[0]), address(series));
        for (uint256 i = 1; i < s.length; i++) {
            assertEq(factory.nextDue(mid), s[i]);
            vm.prank(makeAddr(string.concat("anyone", vm.toString(i))));
            factory.create(mid, s[i]);
        }
        assertEq(factory.nextDue(mid), 0, "all of them exist");
        assertEq(factory.seriesCount(), 6);
        vm.expectRevert(abi.encodeWithSelector(AnnumSeriesFactory.Exists.selector, address(series)));
        factory.create(mid, s[0]);
        uint256 off = s[0] + 1 days;
        vm.expectRevert(abi.encodeWithSelector(AnnumSeriesFactory.NotScheduled.selector, off));
        factory.create(mid, off);
        uint256 far = SeriesCalendar.quarterEndAfter(block.timestamp, 5);
        vm.expectRevert(abi.encodeWithSelector(AnnumSeriesFactory.NotScheduled.selector, far));
        factory.create(mid, far);
        vm.expectRevert(abi.encodeWithSelector(AnnumSeriesFactory.NotListed.selector, bytes32(uint256(9))));
        factory.create(bytes32(uint256(9)), s[1]);
        // a month on, the next month-end comes due
        _wait(31 days);
        uint256 next = factory.nextDue(mid);
        assertEq(next, SeriesCalendar.monthStart(2027, 5), "the end of April");
        assertFalse(_has(s, next));
        factory.create(mid, next);
    }

    function test_delistingStopsNewSeriesOnly() public {
        _split(alice, 1_000e6);
        vm.prank(owner);
        factory.delistMarket(mid);
        assertEq(factory.nextDue(mid), 0);
        uint256 due = factory.schedule()[1];
        vm.expectRevert(abi.encodeWithSelector(AnnumSeriesFactory.NotListed.selector, mid));
        factory.create(mid, due);
        assertGt(_split(bob, 1_000e6), 0, "the series that exists runs on");
    }

    function test_namesSymbolsAndTheFeed() public view {
        uint256 mat = series.maturity();
        (uint256 y, uint256 m, uint256 d) = SeriesCalendar.civil(mat - 1);
        assertEq(y * 10_000 + m * 100 + d, 20_270_131);
        assertEq(series.name(), "Annum Yield, COLL market, 31 Jan 2027");
        assertEq(series.symbol(), "YT-COLL-31JAN2027");
        assertEq(series.principal().name(), "Annum Principal, COLL market, 31 Jan 2027");
        assertEq(series.principal().symbol(), "PT-COLL-31JAN2027");
        AnnumSeriesRateFeed f = AnnumSeriesRateFeed(factory.feedOf(address(series)));
        assertEq(f.series(), address(series));
        assertEq(f.decimals(), 18);
        assertEq(f.description(), "Annum implied fixed rate, COLL market, 31 Jan 2027");
        assertFalse(factory.isQuarterly(mat));
        assertTrue(factory.isQuarterly(factory.schedule()[2]), "the end of March");
        assertEq(address(series.factory()), address(factory));
        assertEq(series.market(), mid);
    }

    function test_addressesDependOnMarketAndMaturityOnly() public {
        uint256 due = factory.nextDue(mid);
        uint256 snap = vm.snapshotState();
        vm.prank(alice);
        address a = factory.create(mid, due);
        vm.revertToState(snap);
        vm.prank(bob);
        address b = factory.create(mid, due);
        assertEq(a, b, "CREATE2 on market and maturity: the creator does not matter");
    }

    function _has(uint256[] memory s, uint256 v) internal pure returns (bool) {
        for (uint256 i; i < s.length; i++) if (s[i] == v) return true;
        return false;
    }
}

/// @notice The implied fixed rate: the supply pools on a line, the nearest pool, Morpho's average, nothing at maturity.
contract ImpliedRateTest is SeriesSetup {
    function setUp() public {
        _setupSeries();
    }

    function test_withOnlyThe30DayPoolItIsTheNearestPool() public view {
        // the first series matures in about 16 days: between 7 and 30, and only the 30 day supply pool exists
        (uint256 r, uint8 src, bool ready) = implied.rateOf(address(series));
        (uint256 m30,) = pools.mid(supplyPool);
        assertTrue(ready);
        assertEq(src, implied.NEAREST_POOL());
        assertEq(r, m30);
        AnnumSeriesRateFeed f = AnnumSeriesRateFeed(factory.feedOf(address(series)));
        (, int256 answer,, uint256 updatedAt,) = f.latestRoundData();
        assertEq(uint256(answer), r);
        assertEq(updatedAt, block.timestamp);
        assertEq(f.source(), implied.NEAREST_POOL());
    }

    function test_onTheLineBetweenTwoPools() public {
        vm.startPrank(owner);
        bytes32 p7 = pools.createPool(mid, 1, 7 days, 0.03e18, 0.2e18, 0.002e18);
        bytes32 p90 = pools.createPool(mid, 1, 90 days, 0.03e18, 0.2e18, 0.002e18);
        vm.stopPrank();
        _liquidity(p7, 1_000_000e6);
        _liquidity(p90, 1_000_000e6);
        // move the 30 day pool off the average: a receiver of the fixed rate on 200k
        AnnumSeriesRateFeed f = AnnumSeriesRateFeed(factory.feedOf(address(series)));
        _open(alice, supplyPool, false, 200_000e6, 20_000e6);
        (uint256 m7,) = pools.mid(p7);
        (uint256 m30,) = pools.mid(supplyPool);
        assertTrue(m30 != m7, "the 30 day pool moved");
        uint256 left = series.maturity() - block.timestamp;
        uint256 expected = m30 >= m7 ? m7 + (m30 - m7) * (left - 7 days) / 23 days : m7 - (m7 - m30) * (left - 7 days) / 23 days;
        (uint256 r, uint8 src,) = implied.rateOf(address(series));
        assertEq(src, implied.POOLS());
        assertEq(r, expected);
        assertEq(uint256(f.latestAnswer()), r);
        // a series further out sits between 30 and 90
        AnnumSeries later = _create(factory.schedule()[2]);
        (r, src,) = implied.rateOf(address(later));
        assertEq(src, implied.POOLS());
        (uint256 m90,) = pools.mid(p90);
        assertTrue((r >= m30 && r <= m90) || (r <= m30 && r >= m90));
    }

    function test_withNoPoolPriceItIsMorphosAverage() public {
        RatePools empty = new RatePools(owner, guardian, IERC20(address(usdg)), oracle);
        AnnumImpliedRate bare = new AnnumImpliedRate(empty, oracle);
        (uint256 r, uint8 src, bool ready) = bare.rateOf(address(series));
        (uint256 avg,, bool ok) = oracle.twar(mid, 1);
        assertTrue(ok && ready);
        assertEq(src, bare.MORPHO_AVERAGE());
        assertEq(r, avg);
        assertApproxEqRel(r, 0.045e18, 0.01e18, "the mock market's supply rate: 5% borrowed at 90%");
        // a pool that exists but has no liquidity is no price either
        vm.prank(owner);
        empty.createPool(mid, 1, 30 days, 0.03e18, 0.2e18, 0.002e18);
        (, src,) = bare.rateOf(address(series));
        assertEq(src, bare.MORPHO_AVERAGE());
    }

    function test_notReadyAtMaturityOrWithoutAnything() public {
        AnnumSeriesRateFeed f = AnnumSeriesRateFeed(factory.feedOf(address(series)));
        vm.expectRevert(AnnumSeriesRateFeed.NoHistory.selector);
        f.getRoundData(1);
        _toMaturity(series);
        (uint256 r, uint8 src, bool ready) = implied.rateOf(address(series));
        assertEq(r, 0);
        assertEq(src, implied.NONE());
        assertFalse(ready);
        vm.expectRevert(AnnumSeriesRateFeed.NotReady.selector);
        f.latestRoundData();
        vm.expectRevert(AnnumSeriesRateFeed.NotReady.selector);
        f.latestAnswer();
        (uint256 pv, uint256 yv,,) = implied.valueOf(address(series), 1_000e6);
        assertEq(pv, 1_000e6, "at maturity a unit of Principal is a USDG");
        assertEq(yv, 0);
    }

    function test_valueAtTheImpliedRate() public view {
        (uint256 pv, uint256 yv, uint256 r, bool ready) = implied.valueOf(address(series), 1_000_000e6);
        assertTrue(ready);
        uint256 left = series.maturity() - block.timestamp;
        assertEq(pv, 1_000_000e6 * 1e18 * 365 days / (1e18 * 365 days + r * left));
        assertEq(pv + yv, 1_000_000e6);
        assertGt(yv, 0);
    }
}
