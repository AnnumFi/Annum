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
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";

/// @notice Short names for markets, shared by the deploy scripts: the collateral's symbol, with a number after it when
///         two markets share one (or the market's place in the list when the symbol cannot be read).
abstract contract MarketNames is Script {
    /// @dev One name per market, in order.
    function _names(bytes32[] memory markets) internal view returns (string[] memory names) {
        names = new string[](markets.length);
        for (uint256 i; i < markets.length; i++) {
            string memory sym = vm.toString(i + 1);
            address c = IMorpho(RH.MORPHO).idToMarketParams(markets[i]).collateralToken;
            try IERC20Metadata(c).symbol() returns (string memory x) {
                if (bytes(x).length > 0 && bytes(x).length <= 16) sym = x;
            } catch {}
            uint256 seen;
            for (uint256 j; j < i; j++) if (keccak256(bytes(names[j])) == keccak256(bytes(sym)) || _startsWith(names[j], sym)) seen++;
            names[i] = seen == 0 ? sym : string.concat(sym, "-", vm.toString(seen + 1));
        }
    }

    function _startsWith(string memory a, string memory p) internal pure returns (bool) {
        bytes memory x = bytes(a);
        bytes memory y = bytes(p);
        if (x.length <= y.length + 1 || x[y.length] != "-") return false;
        for (uint256 k; k < y.length; k++) if (x[k] != y[k]) return false;
        return true;
    }
}

/// @notice Deploys every Annum contract from the deployer wallet (--sender), configures them while the deployer still
///         owns them, and hands every one to the timelock (its admin accepts with AcceptOwnership). Nothing is left with
///         the deployer. Every listed market gets pools for 7, 30, 90 and 180 days on both sides, a rate feed for each,
///         and its own liquidity vault whose targets already cover those eight pools, so every term trades from the
///         first deposit with no timelock step. Env:
///           ADMIN     the timelock's admin (queues and executes rule changes after 48 hours)
///           GUARDIAN  the wallet that can halt at once
///           MARKETS   Morpho market ids to list, comma separated (default: the five largest USDG markets)
///           OUT       where the addresses are written (default broadcast/mainnet.env)
contract Deploy is MarketNames {
    uint32[4] internal TERMS = [7 days, 30 days, 90 days, 180 days];
    /// @dev Each vault's starting weights per term, the same on the borrow and the supply side (basis points; 9,000 in
    ///      all with 1,000 idle). Longer terms need more liquidity for the same capacity, so they get more than an even
    ///      share; see DECISIONS.md. The timelock can change them with setTargets.
    uint16[4] internal WEIGHTS = [600, 1_300, 1_200, 1_400];
    uint16 internal constant IDLE = 1_000;

    struct Out {
        AnnumTimelock timelock;
        RateOracle oracle;
        MarginAssets margins;
        RatePools pools;
        AnnumSwaps swaps;
        AnnumCaps caps;
        AnnumLens lens;
        AnnumOrders orders;
        AnnumVault[] vaults;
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
        o.vaults = new AnnumVault[](markets.length);

        o.margins.list(RH.NVDA, RH.FEED_NVDA_247, 1 days, 3000, 5000);
        o.margins.list(RH.TSLA, RH.FEED_TSLA_247, 1 days, 3000, 5000);
        o.margins.list(RH.SPY, RH.FEED_SPY, 26 hours, 3000, 5000);
        o.pools.setDesks(address(o.swaps), address(o.caps));

        string memory feeds;
        string memory vaults;
        string[] memory names = _names(markets);
        for (uint256 i; i < markets.length; i++) {
            o.oracle.list(markets[i]);
            AnnumVault v = new AnnumVault(me, guardian, o.pools, string.concat("Annum Liquidity, ", names[i], " market"), string.concat("aLIQ-", names[i]));
            o.vaults[i] = v;
            o.pools.setVault(address(v), true);
            bytes32[] memory vp = new bytes32[](TERMS.length * 2);
            uint16[] memory w = new uint16[](TERMS.length * 2);
            for (uint256 t; t < TERMS.length; t++) {
                for (uint8 side; side < 2; side++) {
                    bytes32 id = o.pools.createPool(markets[i], side, TERMS[t], 0.03e18, 0.2e18, 0.002e18);
                    AnnumRateFeed f = new AnnumRateFeed(o.pools, id, string.concat("Annum expected rate, market ", vm.toString(markets[i]), side == 0 ? " borrow " : " supply ", vm.toString(TERMS[t] / 1 days), " days"));
                    feeds = string.concat(feeds, bytes(feeds).length == 0 ? "" : ",", vm.toString(address(f)));
                    vp[t * 2 + side] = id;
                    w[t * 2 + side] = WEIGHTS[t];
                }
            }
            // the vault covers all eight pools of its market from the start; liquidity is placed by rebalance
            v.setTargets(vp, w, IDLE);
            vaults = string.concat(vaults, i == 0 ? "" : ",", vm.toString(address(v)));
        }

        address[] memory owned = new address[](5 + markets.length);
        (owned[0], owned[1], owned[2], owned[3], owned[4]) = (address(o.oracle), address(o.margins), address(o.pools), address(o.swaps), address(o.caps));
        for (uint256 i; i < markets.length; i++) owned[5 + i] = address(o.vaults[i]);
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
                "\nANNUM_VAULTS=", vaults, "\nANNUM_FEEDS=", feeds, "\nANNUM_START_BLOCK=",
                vm.toString(block.number), "\n"
            )
        );
        console2.log("TIMELOCK", address(o.timelock));
        console2.log("SWAPS", address(o.swaps));
        console2.log("POOLS", address(o.pools));
    }
}

/// @notice The timelock's admin takes ownership of every contract handed to it, every market's vault included, and the
///         series factory of phase one when the address file has one. Contracts the timelock already owns are left
///         out, so this also runs after a later deploy hands over only its own contracts. Env: the deploy's address file
///         (ANNUM_TIMELOCK, ANNUM_RATES, ..., ANNUM_VAULTS comma separated, ANNUM_SERIES_FACTORY when deployed).
contract AcceptOwnership is Script {
    function run() external {
        AnnumTimelock tl = AnnumTimelock(payable(vm.envAddress("ANNUM_TIMELOCK")));
        address[] memory vaults = vm.envAddress("ANNUM_VAULTS", ",");
        address[] memory all = new address[](6 + vaults.length);
        all[0] = vm.envAddress("ANNUM_RATES");
        all[1] = vm.envAddress("ANNUM_MARGIN");
        all[2] = vm.envAddress("ANNUM_POOLS");
        all[3] = vm.envAddress("ANNUM_SWAPS");
        all[4] = vm.envAddress("ANNUM_CAPS");
        all[5] = vm.envOr("ANNUM_SERIES_FACTORY", address(0));
        for (uint256 i; i < vaults.length; i++) all[6 + i] = vaults[i];
        uint256 n;
        for (uint256 i; i < all.length; i++) if (all[i] != address(0) && AnnumAuth(all[i]).pendingOwner() == address(tl)) n++;
        address[] memory owned = new address[](n);
        n = 0;
        for (uint256 i; i < all.length; i++) if (all[i] != address(0) && AnnumAuth(all[i]).pendingOwner() == address(tl)) owned[n++] = all[i];
        vm.startBroadcast(msg.sender);
        tl.acceptOwnershipOf(owned);
        vm.stopBroadcast();
        for (uint256 i; i < all.length; i++) require(all[i] == address(0) || AnnumAuth(all[i]).owner() == address(tl), "not owned");
        console2.log("OWNED_BY_TIMELOCK", address(tl));
    }
}
