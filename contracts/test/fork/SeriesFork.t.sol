// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Deployed} from "./Deployed.sol";
import {ForkSetup} from "./ForkSetup.sol";
import {RH} from "../../script/Addresses.sol";
import {DeploySeries} from "../../script/Series.s.sol";
import {AnnumSeries} from "../../src/series/AnnumSeries.sol";
import {AnnumSeriesFactory} from "../../src/series/AnnumSeriesFactory.sol";
import {AnnumImpliedRate, AnnumSeriesRateFeed} from "../../src/series/AnnumImpliedRate.sol";
import {AnnumAuth} from "../../src/governance/AnnumAuth.sol";
import {AnnumTimelock} from "../../src/governance/AnnumTimelock.sol";
import {RateOracle} from "../../src/RateOracle.sol";
import {RatePools} from "../../src/RatePools.sol";
import {IMorpho} from "../../src/interfaces/IMorpho.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// @notice Principal and Yield on the real USDe market: a real USDG deposit into Morpho, Yield collecting the interest
///         Morpho really accrues, a claim and a recombine that really withdraw, and Principal redeemed at maturity.
///         The fork is pinned at the block it starts from (FORK_BLOCK pins an exact one; the public node keeps recent
///         state only).
contract SeriesForkTest is Deployed {
    AnnumImpliedRate implied;
    AnnumSeriesFactory factory;
    AnnumSeries series;

    function _series() internal returns (bool) {
        if (!_deploy()) return false;
        implied = new AnnumImpliedRate(pools, oracle);
        factory = new AnnumSeriesFactory(owner, owner, morpho, oracle, implied);
        vm.prank(owner);
        factory.listMarket(RH.MKT_USDE, "USDe");
        // the second scheduled date: at least a month out wherever in the month the fork starts
        series = AnnumSeries(factory.create(RH.MKT_USDE, factory.schedule()[1]));
        for (uint256 i; i < 2; i++) {
            address who = [alice, bob][i];
            vm.prank(who);
            usdg.approve(address(series), type(uint256).max);
        }
        return true;
    }

    function test_yieldCollectsRealMorphoInterest() public {
        if (!_series()) return;
        (, uint256 i0) = oracle.indices(RH.MKT_USDE);
        uint256 shares0 = morpho.position(RH.MKT_USDE, address(series)).supplyShares;
        vm.prank(alice);
        uint256 m = series.split(250_000e6, alice);
        assertGe(m, 250_000e6 - 2);
        assertEq(morpho.position(RH.MKT_USDE, address(series)).supplyShares - shares0, series.totalShares(), "a real deposit in Morpho");
        _wait(10 days);
        (, uint256 i1) = oracle.indices(RH.MKT_USDE);
        uint256 expected = m * i1 / i0 - m;
        // the USDe market pays lenders a few percent a year
        assertGt(expected, 100e6, "ten days of real interest on 250,000");
        assertLt(expected, 2_000e6);
        AnnumSeries.Holding memory h = series.holding(alice);
        assertApproxEqAbs(h.claimableAssets, expected, 3, "Yield is exactly Morpho's supply interest");
        uint256 before = usdg.balanceOf(alice);
        vm.prank(alice);
        uint256 got = series.claim(alice);
        assertEq(usdg.balanceOf(alice) - before, got, "real USDG out of Morpho");
        assertApproxEqAbs(got, expected, 3);
        // half recombined now, the rest redeemed at maturity at face value
        vm.prank(alice);
        uint256 back = series.recombine(m / 2, alice);
        assertApproxEqAbs(back, m / 2, 2, "the deposit's half, its interest already claimed");
        _wait(series.maturity() - block.timestamp);
        series.checkpoint();
        vm.prank(alice);
        uint256 red = series.redeem(m - m / 2, alice);
        assertLe(red, m - m / 2);
        assertGe(red + 2, m - m / 2, "Principal redeems in full at maturity");
        vm.prank(alice);
        assertGt(series.claim(alice), 0, "and Yield the rest of the term's interest");
        assertLe(series.sharesToAssets(series.totalShares()), 5, "dust only");
    }

    function test_impliedRateOnTheRealMarket() public {
        if (!_series()) return;
        // Deployed gives the USDe market a 30 day supply pool with liquidity, and no other supply pool
        (uint256 r, uint8 src, bool ready) = implied.rateOf(address(series));
        assertTrue(ready);
        assertTrue(src == implied.NEAREST_POOL() || src == implied.POOLS());
        (uint256 m30,) = pools.mid(supplyPool);
        assertEq(r, m30);
        assertGt(r, 0.005e18);
        assertLt(r, 0.3e18);
        (, int256 answer,,,) = AnnumSeriesRateFeed(factory.feedOf(address(series))).latestRoundData();
        assertEq(uint256(answer), r);
        // on a market with no supply pool at all, the implied rate is Morpho's own six hour average
        vm.prank(owner);
        factory.listMarket(RH.MKT_NVDA, "NVDA");
        AnnumSeries nv = AnnumSeries(factory.create(RH.MKT_NVDA, factory.schedule()[0]));
        (r, src, ready) = implied.rateOf(address(nv));
        (uint256 avg,, bool ok) = oracle.twar(RH.MKT_NVDA, 1);
        assertEq(ready, ok);
        if (ok) {
            assertEq(src, implied.MORPHO_AVERAGE());
            assertEq(r, avg);
        }
    }
}

/// @notice The phase one deploy script on a copy of Robinhood Chain, on top of a core deployment (its timelock, oracle and
///         pools): the factory lists every market the oracle lists, belongs to the timelock once its admin accepts, and
///         its first series works. The core deploy script has its own fork test; this one sets only environment names
///         that test does not use, since tests share one environment.
contract SeriesDeployForkTest is ForkSetup {
    function test_seriesDeployScriptEndToEnd() public {
        if (!_fork()) return;
        address admin = makeAddr("admin");
        address guardian = makeAddr("guardian");
        AnnumTimelock timelock = new AnnumTimelock(admin, 48 hours);
        RateOracle oracle = new RateOracle(address(this), guardian, IMorpho(RH.MORPHO), RH.USDG);
        RatePools pools = new RatePools(address(this), guardian, IERC20(RH.USDG), oracle);
        oracle.list(RH.MKT_USDE);
        oracle.list(RH.MKT_MGLO);
        oracle.list(RH.MKT_MGLO_2);
        string memory out = "broadcast/fork-series.env";
        vm.writeFile(out, string.concat("ANNUM_TIMELOCK=", vm.toString(address(timelock)), "\nANNUM_RATES=", vm.toString(address(oracle)), "\nANNUM_POOLS=", vm.toString(address(pools)), "\n"));
        vm.setEnv("SERIES_OUT", out);
        vm.setEnv("GUARDIAN", vm.toString(guardian));
        vm.setEnv("ANNUM_TIMELOCK", vm.toString(address(timelock)));
        vm.setEnv("ANNUM_RATES", vm.toString(address(oracle)));
        vm.setEnv("ANNUM_POOLS", vm.toString(address(pools)));
        DeploySeries.Out memory o = new DeploySeries().run();
        // a dry run then the real one rewrite the same two lines, keeping the core's
        new DeploySeries().run();
        string memory written = vm.readFile(out);
        assertEq(vm.split(written, "ANNUM_SERIES_FACTORY=").length, 2, "written once");
        assertEq(vm.split(written, "ANNUM_POOLS=").length, 2, "the core's lines are kept");
        assertEq(o.factory.marketCount(), 3);
        assertEq(o.factory.tagOf(RH.MKT_USDE), "USDe");
        assertEq(o.factory.tagOf(RH.MKT_MGLO_2), "mGLO-2");
        assertEq(o.factory.pendingOwner(), address(timelock));
        assertEq(o.factory.guardian(), guardian);
        assertEq(address(o.implied.pools()), address(pools));
        // the admin accepts the factory
        address[] memory owned = new address[](1);
        owned[0] = address(o.factory);
        vm.prank(admin);
        timelock.acceptOwnershipOf(owned);
        assertEq(AnnumAuth(address(o.factory)).owner(), address(timelock));
        // anyone creates the first due series; a deposit goes in and comes back out
        AnnumSeries s = AnnumSeries(o.factory.create(RH.MKT_USDE, o.factory.nextDue(RH.MKT_USDE)));
        address carol = makeAddr("carol");
        deal(RH.USDG, carol, 10_000e6);
        vm.startPrank(carol);
        IERC20(RH.USDG).approve(address(s), type(uint256).max);
        uint256 m = s.split(10_000e6, carol);
        vm.warp(block.timestamp + 1 days);
        assertGe(s.recombine(m, carol), 10_000e6 - 2);
        vm.stopPrank();
    }
}
