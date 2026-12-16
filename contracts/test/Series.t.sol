// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {SeriesSetup} from "./utils/SeriesSetup.sol";
import {AnnumSeries} from "../src/series/AnnumSeries.sol";
import {AnnumPrincipal} from "../src/series/AnnumPrincipal.sol";
import {AnnumAuth} from "../src/governance/AnnumAuth.sol";

/// @notice Principal and Yield on a mock Morpho market: the split, the interest, transfers, recombine, redeem, maturity,
///         post-maturity interest, the pause and a loss.
contract SeriesTest is SeriesSetup {
    function setUp() public {
        _setupSeries();
    }

    function test_splitMintsEqualPrincipalAndYield() public {
        uint256 m = _split(alice, 1_000_000e6);
        assertLe(m, 1_000_000e6, "never more than went in");
        assertGe(m, 1_000_000e6 - 2, "and at most two units less");
        assertEq(series.balanceOf(alice), m);
        assertEq(series.principal().balanceOf(alice), m);
        assertEq(series.totalSupply(), series.principal().totalSupply());
        assertEq(morpho.position(mid, address(series)).supplyShares, series.totalShares(), "a real Morpho deposit, share for share");
        assertEq(usdg.balanceOf(address(series)), 0, "nothing sits in the series");
    }

    function test_previewSplitIsWhatSplitMints() public {
        _wait(3 days);
        uint256 p = series.previewSplit(123_456_789);
        assertEq(_split(bob, 123_456_789), p);
    }

    function test_yieldCollectsTheFloatingInterest() public {
        uint256 i0 = _morphoIndex();
        uint256 m = _split(alice, 1_000_000e6);
        _wait(10 days);
        uint256 i1 = _morphoIndex();
        uint256 expected = m * i1 / i0 - m;
        assertGt(expected, 1_000e6, "4.5% a year on a million for ten days");
        (,,, uint256 claimable,) = _holding(alice);
        assertApproxEqAbs(claimable, expected, 3, "Yield earns exactly Morpho's supply interest");
        uint256 before = usdg.balanceOf(alice);
        vm.prank(alice);
        uint256 got = series.claim(alice);
        assertEq(usdg.balanceOf(alice) - before, got);
        assertApproxEqAbs(got, claimable, 1);
        // the Principal is still worth its face value, and there is nothing more to claim
        assertApproxEqAbs(series.previewRecombine(m), m, 2);
        (,,, claimable,) = _holding(alice);
        assertEq(claimable, 0);
    }

    function test_claimTwiceInOneBlockPaysOnce() public {
        _split(alice, 500_000e6);
        _wait(5 days);
        vm.startPrank(alice);
        assertGt(series.claim(alice), 0);
        assertEq(series.claim(alice), 0);
        vm.stopPrank();
    }

    function test_principalRedeemsInFullAtMaturity() public {
        uint256 i0 = _morphoIndex();
        uint256 m = _split(alice, 2_000_000e6);
        _toMaturity(series);
        uint256 im = _morphoIndex();
        series.checkpoint();
        assertEq(series.maturityIndex(), im, "fixed in the maturity second");
        uint256 before = usdg.balanceOf(alice);
        vm.prank(alice);
        uint256 got = series.redeem(m, alice);
        assertEq(usdg.balanceOf(alice) - before, got);
        assertLe(got, m, "one USDG a unit, no more");
        assertGe(got, m - 2, "and in full, to two units");
        assertEq(series.principal().balanceOf(alice), 0);
        // Yield still claims the whole term's interest
        vm.prank(alice);
        uint256 interest = series.claim(alice);
        assertApproxEqAbs(interest, m * im / i0 - m, 3);
    }

    function test_interestAfterMaturityBelongsToPrincipal() public {
        uint256 m = _split(alice, 1_000_000e6);
        _toMaturity(series);
        series.checkpoint();
        (,,, uint256 atMaturity,) = _holding(alice);
        uint256 im = series.maturityIndex();
        _wait(30 days);
        (,,, uint256 later,) = _holding(alice);
        assertApproxEqAbs(later, atMaturity * _morphoIndex() / im, 2, "Yield's interest stops at maturity (its shares still sit in Morpho)");
        vm.prank(alice);
        uint256 got = series.redeem(m, alice);
        assertApproxEqAbs(got, m * _morphoIndex() / im, 2, "Principal kept earning after maturity");
        assertGt(got, m + 3_000e6);
    }

    function test_maturityIndexIsOnTheLineWhenNobodyCameOnTime() public {
        _split(alice, 1_000_000e6);
        uint256 snap = vm.snapshotState();
        _toMaturity(series);
        uint256 exact = _morphoIndex();
        vm.revertToState(snap);
        _wait(series.maturity() - block.timestamp + 12 days);
        series.checkpoint();
        // the line between two points of an index that compounds sits a little above it: here a few millionths, with
        // nobody touching Morpho for a month either side (on the real chain Morpho accrues every few seconds)
        assertApproxEqRel(series.maturityIndex(), exact, 5e12, "within a few millionths of the index at the maturity second");
        assertGe(series.maturityIndex(), exact);
        assertLt(series.maturityIndex(), _morphoIndex());
    }

    function test_transferMovesOnlyFutureInterest() public {
        uint256 i0 = _morphoIndex();
        uint256 m = _split(alice, 1_000_000e6);
        _wait(5 days);
        uint256 i1 = _morphoIndex();
        vm.prank(alice);
        series.transfer(bob, m);
        _wait(5 days);
        uint256 i2 = _morphoIndex();
        (,,, uint256 a,) = _holding(alice);
        (,,, uint256 b,) = _holding(bob);
        // alice's interest is counted in shares at i1 and is worth more by now, since it sits in Morpho too
        assertApproxEqAbs(a, (m * i1 / i0 - m) * i2 / i1, 3, "alice keeps the first five days");
        assertApproxEqAbs(b, m * i2 / i1 - m, 3, "bob gets the next five");
        vm.prank(bob);
        series.claim(bob);
        vm.prank(alice);
        series.claim(alice);
    }

    function test_transferFromAndToSelfSettles() public {
        uint256 m = _split(alice, 1_000_000e6);
        _wait(5 days);
        vm.prank(alice);
        series.approve(carol, m);
        vm.prank(carol);
        series.transferFrom(alice, alice, m);
        (,,, uint256 a,) = _holding(alice);
        assertGt(a, 0);
        assertEq(series.balanceOf(alice), m);
    }

    function test_recombineAnyTimeGivesTheDepositAndItsInterest() public {
        uint256 i0 = _morphoIndex();
        uint256 m = _split(alice, 1_000_000e6);
        _wait(7 days);
        uint256 i1 = _morphoIndex();
        uint256 before = usdg.balanceOf(alice);
        vm.prank(alice);
        uint256 got = series.recombine(m, alice);
        assertEq(usdg.balanceOf(alice) - before, got);
        assertApproxEqAbs(got, m * i1 / i0, 3, "the same as a Morpho deposit");
        assertEq(series.balanceOf(alice), 0);
        assertEq(series.principal().balanceOf(alice), 0);
        assertLe(series.totalShares(), 2e6, "only rounding dust is left");
    }

    function test_recombinePartlyKeepsTheRest() public {
        uint256 m = _split(alice, 1_000_000e6);
        _wait(7 days);
        vm.prank(alice);
        series.recombine(m / 4, alice);
        assertEq(series.balanceOf(alice), m - m / 4);
        assertEq(series.principal().balanceOf(alice), m - m / 4);
        _wait(7 days);
        (,,, uint256 c,) = _holding(alice);
        assertGt(c, 0, "the rest keeps earning");
    }

    function test_recombineNeedsBothHalves() public {
        uint256 m = _split(alice, 1_000_000e6);
        AnnumPrincipal pt = series.principal();
        vm.prank(alice);
        pt.transfer(bob, 1);
        vm.prank(alice);
        vm.expectRevert();
        series.recombine(m, alice);
        vm.prank(bob);
        vm.expectRevert();
        series.recombine(1, bob);
    }

    function test_recombineAfterMaturityIsRedeemPlusInterest() public {
        uint256 i0 = _morphoIndex();
        uint256 m = _split(alice, 1_000_000e6);
        _toMaturity(series);
        uint256 im = _morphoIndex();
        vm.prank(alice);
        uint256 got = series.recombine(m, alice);
        assertApproxEqAbs(got, m * im / i0, 3);
    }

    function test_actionsAtTheWrongTimeRevert() public {
        vm.prank(alice);
        vm.expectRevert(AnnumSeries.ZeroAmount.selector);
        series.split(0, alice);
        uint256 m = _split(alice, 1_000e6);
        vm.prank(alice);
        vm.expectRevert(AnnumSeries.NotMatured.selector);
        series.redeem(m, alice);
        _toMaturity(series);
        vm.prank(alice);
        vm.expectRevert(AnnumSeries.Expired.selector);
        series.split(1_000e6, alice);
        assertEq(series.previewSplit(1_000e6), 0);
        vm.prank(alice);
        vm.expectRevert(AnnumSeries.ZeroAmount.selector);
        series.redeem(0, alice);
    }

    function test_pauseStopsNewSplitsOnly() public {
        uint256 m = _split(alice, 1_000_000e6);
        vm.prank(alice);
        vm.expectRevert(AnnumAuth.NotGuardian.selector);
        factory.setPaused(mid, true);
        vm.prank(guardian);
        factory.setPaused(mid, true);
        vm.prank(bob);
        vm.expectRevert(AnnumSeries.Paused.selector);
        series.split(1_000e6, bob);
        // everything that leaves still works
        _wait(3 days);
        vm.startPrank(alice);
        series.transfer(bob, m / 2);
        series.principal().transfer(bob, m / 2);
        series.claim(alice);
        series.recombine(m - m / 2, alice);
        vm.stopPrank();
        _toMaturity(series);
        vm.prank(bob);
        series.redeem(m / 2, bob);
        // the global pause, and lifting both
        vm.startPrank(guardian);
        factory.setPaused(mid, false);
        factory.setPaused(bytes32(0), true);
        vm.stopPrank();
        AnnumSeries next = _create(factory.nextDue(mid));
        vm.prank(bob);
        vm.expectRevert(AnnumSeries.Paused.selector);
        next.split(1_000e6, bob);
        vm.prank(guardian);
        factory.setPaused(bytes32(0), false);
        assertGt(_splitIn(next, bob, 1_000e6), 0);
    }

    function test_aMorphoLossStopsSplitsAndFallsOnTheDeposit() public {
        uint256 m = _split(alice, 1_000_000e6);
        _wait(2 days);
        series.checkpoint();
        // a tenth of the market written off
        morpho.writeOff(mid, 1_100_000e6);
        vm.prank(bob);
        vm.expectRevert();
        series.split(1_000e6, bob);
        assertEq(series.previewSplit(1_000e6), 0);
        (,,, uint256 c0,) = _holding(alice);
        _wait(1 days);
        (,,, uint256 c1,) = _holding(alice);
        assertLe(c1, c0 + c0 / 100, "no interest is counted while the index is under its high-water mark");
        vm.prank(alice);
        uint256 got = series.recombine(m, alice);
        assertLt(got, m * 95 / 100, "the loss is the depositor's, as in Morpho");
        assertGt(got, m * 85 / 100);
    }

    function test_yieldStillMovesWhenTheRateModelIsDown() public {
        uint256 m = _split(alice, 1_000_000e6);
        _wait(2 days);
        series.checkpoint();
        (,,, uint256 before,) = _holding(alice);
        _wait(1 days);
        irm.setBroken(true);
        // no interest is counted while the rate model does not answer, and nothing that moves Yield waits on it
        assertEq(series.indexNow(), series.peakIndex());
        vm.prank(alice);
        series.transfer(bob, m / 2);
        assertEq(series.balanceOf(bob), m / 2);
        irm.setBroken(false);
        (,,, uint256 after_,) = _holding(alice);
        assertGt(after_, before, "the day it missed is counted once the model answers again");
    }

    function test_principalTokenOnlyMovesThroughItsSeries() public {
        AnnumPrincipal pt = series.principal();
        assertEq(pt.series(), address(series));
        assertEq(pt.decimals(), 6);
        assertEq(series.decimals(), 6);
        vm.expectRevert(AnnumPrincipal.NotSeries.selector);
        pt.mint(alice, 1);
        vm.expectRevert(AnnumPrincipal.NotSeries.selector);
        pt.burn(alice, 1);
    }

    function test_summaryAndHolding() public {
        uint256 m = _split(alice, 1_000_000e6);
        _wait(4 days);
        AnnumSeries.Summary memory s = series.summary();
        assertEq(s.market, mid);
        assertEq(s.principalSupply, m);
        assertEq(s.yieldSupply, m);
        assertFalse(s.matured);
        assertGe(s.totalShares, s.reserveShares);
        assertGt(s.totalAssets, m, "the deposit has earned");
        assertEq(s.index, s.morphoIndex);
        (uint256 p, uint256 y,, uint256 c, uint256 pa) = _holding(alice);
        assertEq(p, m);
        assertEq(y, m);
        assertGt(c, 0);
        assertApproxEqAbs(pa, m, 2);
    }

    function _holding(address a) internal view returns (uint256, uint256, uint256, uint256, uint256) {
        AnnumSeries.Holding memory h = series.holding(a);
        return (h.principal, h.yield, h.claimableShares, h.claimableAssets, h.principalAssets);
    }
}
