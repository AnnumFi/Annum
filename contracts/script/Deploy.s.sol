// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {RH} from "./Addresses.sol";
import {AnnumTimelock} from "../src/governance/AnnumTimelock.sol";
import {AnnumAuth} from "../src/governance/AnnumAuth.sol";
import {RateOracle} from "../src/RateOracle.sol";
import {MarginAssets} from "../src/MarginAssets.sol";
import {RatePools} from "../src/RatePools.sol";
import {AnnumSwaps} from "../src/AnnumSwaps.sol";
import {AnnumCaps} from "../src/AnnumCaps.sol";
import {AnnumLens} from "../src/AnnumLens.sol";
import {AnnumOrders} from "../src/AnnumOrders.sol";
import {AnnumVault} from "../src/AnnumVault.sol";
import {AnnumRateFeed} from "../src/AnnumRateFeed.sol";
import {IMorpho} from "../src/interfaces/IMorpho.sol";

/// @notice Deploys every Annum contract from the deployer wallet (--sender), configures them while the deployer still
///         owns them, and hands every one to the timelock (its admin accepts with AcceptOwnership). Nothing is left with
///         the deployer. Env:
///           ADMIN     the timelock's admin (queues and executes rule changes after 48 hours)
///           GUARDIAN  the wallet that can halt at once
///           MARKETS   Morpho market ids to list, comma separated (default: the five largest USDG markets)
///           OUT       where the addresses are written (default broadcast/mainnet.env)
contract Deploy is Script {
    uint32[4] internal TERMS = [7 days, 30 days, 90 days, 180 days];

    struct Out {
        AnnumTimelock timelock;
        RateOracle oracle;
        MarginAssets margins;
        RatePools pools;
        AnnumSwaps swaps;
        AnnumCaps caps;
        AnnumLens lens;
        AnnumOrders orders;
        AnnumVault vault;
    }

    function _markets() internal view returns (bytes32[] memory ids) {
        bytes32[] memory def = new bytes32[](5);
        (def[0], def[1], def[2], def[3], def[4]) = (RH.MKT_USDE, RH.MKT_SYRUP_USDG, RH.MKT_MGLO, RH.MKT_MGLO_2, RH.MKT_SPUSDG);
        ids = vm.envOr("MARKETS", ",", def);
    }

    function run() external returns (Out memory o) {
        require(block.chainid == RH.CHAIN_ID, "not Robinhood Chain");
        address admin = vm.envAddress("ADMIN");
        address guardian = vm.envAddress("GUARDIAN");
        string memory out = vm.envOr("OUT", string("broadcast/mainnet.env"));
        bytes32[] memory markets = _markets();
        address me = msg.sender;
        require(admin != me && guardian != me, "the deployer keeps no role");

        vm.startBroadcast(me);
        o.timelock = new AnnumTimelock(admin, 48 hours);
        o.oracle = new RateOracle(me, guardian, IMorpho(RH.MORPHO), RH.USDG);
        o.margins = new MarginAssets(me, guardian, RH.FEED_USDG_USD);
        o.pools = new RatePools(me, guardian, IERC20(RH.USDG), o.oracle);
        o.swaps = new AnnumSwaps(me, guardian, IERC20(RH.USDG), o.oracle, o.pools, o.margins);
        o.caps = new AnnumCaps(me, guardian, o.pools);
        o.lens = new AnnumLens(o.swaps);
        o.orders = new AnnumOrders(o.swaps);
        o.vault = new AnnumVault(me, guardian, o.pools, "Annum Liquidity", "aLIQ");

        o.margins.list(RH.NVDA, RH.FEED_NVDA_247, 1 days, 3000, 5000);
        o.margins.list(RH.TSLA, RH.FEED_TSLA_247, 1 days, 3000, 5000);
        o.margins.list(RH.SPY, RH.FEED_SPY, 26 hours, 3000, 5000);
        o.pools.setDesks(address(o.swaps), address(o.caps));
        o.pools.setVault(address(o.vault), true);

        bytes32[] memory vaultPools = new bytes32[](markets.length * 6 > 9 ? 9 : markets.length * 6);
        uint256 v;
        string memory feeds;
        for (uint256 i; i < markets.length; i++) {
            o.oracle.list(markets[i]);
            for (uint256 t; t < TERMS.length; t++) {
                for (uint8 side; side < 2; side++) {
                    bytes32 id = o.pools.createPool(markets[i], side, TERMS[t], 0.03e18, 0.2e18, 0.002e18);
                    AnnumRateFeed f = new AnnumRateFeed(o.pools, id, string.concat("Annum expected rate, market ", vm.toString(markets[i]), side == 0 ? " borrow " : " supply ", vm.toString(TERMS[t] / 1 days), " days"));
                    feeds = string.concat(feeds, bytes(feeds).length == 0 ? "" : ",", vm.toString(address(f)));
                    if (v < vaultPools.length && t == 1) vaultPools[v++] = id;
                }
            }
        }
        // the vault starts on the 30 day pools of the listed markets, evenly, with 10% idle
        uint16 idle = 1_000;
        uint16 spread = 10_000 - idle;
        bytes32[] memory vp = new bytes32[](v);
        uint16[] memory w = new uint16[](v);
        for (uint256 i; i < v; i++) {
            vp[i] = vaultPools[i];
            w[i] = uint16(spread / v);
        }
        if (v > 0) {
            w[0] += uint16(spread - (spread / v) * v);
            o.vault.setTargets(vp, w, idle);
        }

        address[6] memory owned = [address(o.oracle), address(o.margins), address(o.pools), address(o.swaps), address(o.caps), address(o.vault)];
        for (uint256 i; i < owned.length; i++) AnnumAuth(owned[i]).transferOwnership(address(o.timelock));
        vm.stopBroadcast();

        for (uint256 i; i < owned.length; i++) require(AnnumAuth(owned[i]).pendingOwner() == address(o.timelock), "handover");
        require(o.timelock.admin() == admin && o.timelock.delay() == 48 hours, "timelock");
        vm.writeFile(
            out,
            string.concat(
                "ANNUM_TIMELOCK=", vm.toString(address(o.timelock)), "\nANNUM_RATES=", vm.toString(address(o.oracle)),
                "\nANNUM_MARGIN=", vm.toString(address(o.margins)), "\nANNUM_POOLS=", vm.toString(address(o.pools)),
                "\nANNUM_SWAPS=", vm.toString(address(o.swaps)), "\nANNUM_CAPS=", vm.toString(address(o.caps)),
                "\nANNUM_LENS=", vm.toString(address(o.lens)), "\nANNUM_ORDERS=", vm.toString(address(o.orders)),
                "\nANNUM_VAULTS=", vm.toString(address(o.vault)), "\nANNUM_FEEDS=", feeds, "\nANNUM_START_BLOCK=",
                vm.toString(block.number), "\n"
            )
        );
        console2.log("TIMELOCK", address(o.timelock));
        console2.log("SWAPS", address(o.swaps));
        console2.log("POOLS", address(o.pools));
    }
}

/// @notice The timelock's admin takes ownership of every contract handed to it. Env: ADDRESSES (the deploy's env file).
contract AcceptOwnership is Script {
    function run() external {
        AnnumTimelock tl = AnnumTimelock(payable(vm.envAddress("ANNUM_TIMELOCK")));
        address[] memory owned = new address[](6);
        owned[0] = vm.envAddress("ANNUM_RATES");
        owned[1] = vm.envAddress("ANNUM_MARGIN");
        owned[2] = vm.envAddress("ANNUM_POOLS");
        owned[3] = vm.envAddress("ANNUM_SWAPS");
        owned[4] = vm.envAddress("ANNUM_CAPS");
        owned[5] = vm.envAddress("ANNUM_VAULTS");
        vm.startBroadcast(msg.sender);
        tl.acceptOwnershipOf(owned);
        vm.stopBroadcast();
        for (uint256 i; i < owned.length; i++) require(AnnumAuth(owned[i]).owner() == address(tl), "not owned");
        console2.log("OWNED_BY_TIMELOCK", address(tl));
    }
}
