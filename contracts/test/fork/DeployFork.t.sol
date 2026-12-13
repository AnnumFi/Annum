// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {ForkSetup} from "./ForkSetup.sol";
import {RH} from "../../script/Addresses.sol";
import {Deploy} from "../../script/Deploy.s.sol";
import {AnnumSwaps} from "../../src/AnnumSwaps.sol";
import {AnnumVault} from "../../src/AnnumVault.sol";
import {AnnumAuth} from "../../src/governance/AnnumAuth.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// @notice The deploy script, run on a copy of Robinhood Chain: everything deployed, configured and handed to the
///         timelock; the admin accepts; liquidity comes in through the vault; a borrower locks; a lender earns.
contract DeployForkTest is ForkSetup {
    function test_deployScriptEndToEnd() public {
        if (!_fork()) return;
        address admin = makeAddr("admin");
        address guardian = makeAddr("guardian");
        vm.setEnv("ADMIN", vm.toString(admin));
        vm.setEnv("GUARDIAN", vm.toString(guardian));
        vm.setEnv("OUT", "broadcast/fork-test.env");
        vm.setEnv("MARKETS", string.concat(vm.toString(RH.MKT_USDE), ",", vm.toString(RH.MKT_SYRUP_USDG)));
        Deploy d = new Deploy();
        Deploy.Out memory o = d.run(); // this test is the deployer
        // everything belongs to the timelock once its admin accepts
        address[] memory owned = new address[](6);
        (owned[0], owned[1], owned[2], owned[3], owned[4], owned[5]) =
            (address(o.oracle), address(o.margins), address(o.pools), address(o.swaps), address(o.caps), address(o.vault));
        vm.prank(admin);
        o.timelock.acceptOwnershipOf(owned);
        for (uint256 i; i < 6; i++) assertEq(AnnumAuth(owned[i]).owner(), address(o.timelock));
        // 7, 30, 90 and 180 days on both sides of both markets, each with its rate feed
        assertEq(o.pools.poolCount(), 16);
        assertEq(o.oracle.marketCount(), 2);
        uint32[4] memory terms = [uint32(7 days), 30 days, 90 days, 180 days];
        for (uint256 t; t < 4; t++) {
            for (uint8 side; side < 2; side++) {
                (bytes32 market,, uint32 term, bool active) = o.pools.info(o.pools.poolId(RH.MKT_USDE, side, terms[t]));
                assertEq(market, RH.MKT_USDE);
                assertEq(term, terms[t]);
                assertTrue(active);
            }
        }
        string memory written = vm.readFile("broadcast/fork-test.env");
        assertEq(vm.split(vm.split(written, "ANNUM_FEEDS=")[1], ",").length, 16);
        // the average needs time; liquidity comes in through the vault
        vm.warp(block.timestamp + 2 hours);
        address lp = makeAddr("lp");
        deal(RH.USDG, lp, 5_000_000e6);
        vm.startPrank(lp);
        IERC20(RH.USDG).approve(address(o.vault), type(uint256).max);
        o.vault.deposit(5_000_000e6, lp);
        vm.stopPrank();
        o.vault.rebalance();
        assertGt(o.pools.sharesOf(o.pools.poolId(RH.MKT_USDE, 0, 30 days), address(o.vault)), 0);
        // a borrower locks, a lender earns
        address alice = makeAddr("alice");
        deal(RH.USDG, alice, 1_000_000e6);
        vm.startPrank(alice);
        IERC20(RH.USDG).approve(address(o.swaps), type(uint256).max);
        AnnumSwaps.OpenParams memory p;
        p.pool = o.pools.poolId(RH.MKT_USDE, 0, 30 days);
        p.payFixed = true;
        p.notional = 200_000e6;
        p.margin = 5_000e6;
        p.limitRate = type(uint256).max;
        p.recipient = alice;
        p.deadline = block.timestamp;
        uint256 id = o.swaps.open(p);
        uint256 e = o.swaps.openEarn(AnnumSwaps.EarnParams(o.pools.poolId(RH.MKT_USDE, 1, 30 days), 100_000e6, 0, false, 0, alice, block.timestamp));
        vm.stopPrank();
        assertGt(id, 0);
        assertGt(e, id);
        assertGt(o.lens.lockQuote(p.pool, address(0), 100_000e6).lockedRate, 0);
    }
}
