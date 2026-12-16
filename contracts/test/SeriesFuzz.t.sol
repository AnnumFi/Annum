// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {SeriesSetup} from "./utils/SeriesSetup.sol";
import {AnnumSeries} from "../src/series/AnnumSeries.sol";

/// @notice Random sequences of splits, transfers of either half, recombines, claims, redeems, rate changes and time,
///         checked after every step: Principal and Yield are always backed by the Morpho shares the series holds,
///         and once everyone has left, only rounding dust is left behind and nobody was paid more than went in plus
///         Morpho's interest.
contract SeriesFuzzTest is SeriesSetup {
    address[3] actors;
    uint256 paidIn;
    uint256 paidOut;
    uint256 ops;

    function setUp() public {
        _setupSeries();
        actors = [alice, bob, carol];
        // a deep market, so every withdrawal finds liquidity whatever the rate does
        _lend(makeAddr("deep"), 60_000_000e6);
        for (uint256 i; i < 3; i++) usdg.mint(actors[i], 100_000_000e6);
    }

    function _pendingShares(address a) internal view returns (uint256) {
        return series.claimableShares(a) - series.owedShares(a);
    }

    /// @dev The series' own books against Morpho's: what it holds covers every unit of Principal at the index it counts
    ///      with, every unit of interest settled and every unit still accruing to a holder.
    function _checkBacked() internal view {
        uint256 held = morpho.position(mid, address(series)).supplyShares;
        uint256 total = series.totalShares();
        assertGe(held, total, "the series holds at least the shares it counts");
        uint256 idx = series.indexNow();
        uint256 reserve = Math.mulDiv(series.principal().totalSupply(), 1e24, idx, Math.Rounding.Ceil);
        uint256 pending;
        for (uint256 i; i < 3; i++) pending += _pendingShares(actors[i]);
        assertGe(total, reserve + series.totalOwedShares() + pending, "Principal and Yield are backed");
        if (block.timestamp < series.maturity()) assertEq(series.totalSupply(), series.principal().totalSupply(), "equal halves before maturity");
    }

    function _usdgOut(address who, uint256 before) internal {
        paidOut += usdg.balanceOf(who) - before;
    }

    function _step(uint256 seed) internal {
        address who = actors[seed % 3];
        address other = actors[(seed / 3) % 3];
        uint256 kind = (seed / 9) % 8;
        uint256 x = seed / 72;
        uint256 before = usdg.balanceOf(who);
        uint256 yt = series.balanceOf(who);
        uint256 pt = series.principal().balanceOf(who);
        bool matured = block.timestamp >= series.maturity();
        vm.startPrank(who);
        if (kind == 0 && !matured) {
            // below about a hundred units a split mints nothing and is refused (ZeroAmount), which is checked elsewhere
            uint256 amt = bound(x, 100, 2_000_000e6);
            series.split(amt, who);
            paidIn += amt;
        } else if (kind == 1 && yt > 0 && pt > 0) {
            uint256 amt = bound(x, 1, yt < pt ? yt : pt);
            series.recombine(amt, who);
        } else if (kind == 2 && yt > 0) {
            series.transfer(other, bound(x, 1, yt));
        } else if (kind == 3 && pt > 0) {
            series.principal().transfer(other, bound(x, 1, pt));
        } else if (kind == 4) {
            series.claim(who);
        } else if (kind == 5 && matured && pt > 0) {
            series.redeem(bound(x, 1, pt), who);
        } else if (kind == 6) {
            vm.stopPrank();
            // Morpho charges the rate model's rate from its last update, so a new rate starts from an accrual (as the
            // adaptive rate model's own path does on the real chain)
            morpho.accrueInterest(mp);
            irm.setRate(bound(x, 0, uint256(40e16) / 365 days));
            vm.startPrank(who);
        } else {
            vm.stopPrank();
            _wait(bound(x, 1, 6 days));
            vm.startPrank(who);
        }
        vm.stopPrank();
        if (usdg.balanceOf(who) > before) _usdgOut(who, before);
        ops++;
    }

    function testFuzz_alwaysBackedAndNobodyIsOverpaid(uint256[14] calldata seeds) public {
        uint256 i0 = _morphoIndex();
        for (uint256 i; i < seeds.length; i++) {
            _step(seeds[i]);
            _checkBacked();
        }
        // everyone leaves after maturity
        _toMaturity(series);
        _wait(1 days);
        for (uint256 i; i < 3; i++) {
            address a = actors[i];
            uint256 before = usdg.balanceOf(a);
            vm.startPrank(a);
            uint256 pt = series.principal().balanceOf(a);
            if (pt > 0) series.redeem(pt, a);
            series.claim(a);
            vm.stopPrank();
            _usdgOut(a, before);
            _checkBacked();
        }
        assertEq(series.principal().totalSupply(), 0);
        assertEq(series.totalOwedShares(), 0);
        // only rounding is left: a few units per action at most
        uint256 dust = series.sharesToAssets(series.totalShares());
        assertLe(dust, 3 * (ops + 3) + 1, "dust");
        // and nobody was paid more than came in plus what Morpho paid on it
        assertLe(paidOut, paidIn * _morphoIndex() / i0 + 1, "never more than in plus Morpho's interest");
    }

    function testFuzz_splitThenRecombineNeverGains(uint256 amount, uint256 dt) public {
        amount = bound(amount, 100, 50_000_000e6);
        dt = bound(dt, 0, 15 days);
        uint256 i0 = _morphoIndex();
        uint256 before = usdg.balanceOf(bob);
        uint256 m = _split(bob, amount);
        assertLe(m, amount);
        if (dt > 0) _wait(dt);
        vm.prank(bob);
        uint256 got = series.recombine(m, bob);
        assertEq(usdg.balanceOf(bob), before - amount + got);
        assertLe(got, amount * _morphoIndex() / i0 + 1, "no more than the same deposit in Morpho");
        assertGe(got + 3, amount * _morphoIndex() / i0 > 3 ? amount * _morphoIndex() / i0 - 3 : 0, "and no less, to a few units");
    }

    function testFuzz_redeemAtMaturityIsFaceValue(uint256 amount, uint256 late) public {
        amount = bound(amount, 1e6, 50_000_000e6);
        late = bound(late, 0, 2 hours);
        uint256 m = _split(carol, amount);
        _toMaturity(series);
        if (late > 0) _wait(late);
        series.checkpoint();
        uint256 im = series.maturityIndex();
        vm.prank(carol);
        uint256 got = series.redeem(m, carol);
        uint256 face = m * _morphoIndex() / im;
        assertLe(got, face);
        assertGe(got + 2, face, "face value plus any time after maturity, to two units");
    }
}
