// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {console2} from "forge-std/Script.sol";
import {RH} from "./Addresses.sol";
import {MarketNames} from "./Deploy.s.sol";
import {RateOracle} from "../src/RateOracle.sol";
import {RatePools} from "../src/RatePools.sol";
import {AnnumAuth} from "../src/governance/AnnumAuth.sol";
import {AnnumImpliedRate} from "../src/series/AnnumImpliedRate.sol";
import {AnnumSeriesFactory} from "../src/series/AnnumSeriesFactory.sol";
import {IMorpho} from "../src/interfaces/IMorpho.sol";

/// @notice Phase one, Principal and Yield, on top of the core deployment: the implied rate (no owner) and the series
///         factory, which lists every market RateOracle lists (named like the vaults: the collateral's symbol) and is
///         handed to the timelock (its admin accepts with AcceptOwnership, which now includes the factory). The deployer
///         keeps no role. No series is created here: the dates are the rule's, and anyone (Annum's keeper) creates each
///         one when it is due. Env:
///           GUARDIAN  the wallet that can pause new splits at once (the core deploy's guardian)
///           OUT       the core deploy's address file, read and then extended (default broadcast/mainnet.env); every
///                     earlier line is kept and ANNUM_SERIES_FACTORY and ANNUM_IMPLIED_RATE are written (replaced when
///                     a dry run already wrote them). SERIES_OUT, when set, is used instead (tests running side by side
///                     with the core deploy's own test share one environment)
///         and from that file: ANNUM_TIMELOCK, ANNUM_RATES, ANNUM_POOLS.
contract DeploySeries is MarketNames {
    struct Out {
        AnnumImpliedRate implied;
        AnnumSeriesFactory factory;
        bytes32[] markets;
    }

    function run() external returns (Out memory o) {
        require(block.chainid == RH.CHAIN_ID, "not Robinhood Chain");
        string memory out = vm.envOr("SERIES_OUT", vm.envOr("OUT", string("broadcast/mainnet.env")));
        address guardian = vm.envAddress("GUARDIAN");
        address timelock = vm.envAddress("ANNUM_TIMELOCK");
        RateOracle oracle = RateOracle(vm.envAddress("ANNUM_RATES"));
        RatePools pools = RatePools(vm.envAddress("ANNUM_POOLS"));
        address me = msg.sender;
        require(guardian != me && timelock != me, "the deployer keeps no role");
        require(address(pools.oracle()) == address(oracle), "pools and oracle are not one deployment");
        require(timelock.code.length > 0, "no timelock at ANNUM_TIMELOCK");

        // every market the oracle lists, in its order
        uint256 n;
        for (uint256 i; i < oracle.marketCount(); i++) if (oracle.isListed(oracle.markets(i))) n++;
        o.markets = new bytes32[](n);
        n = 0;
        for (uint256 i; i < oracle.marketCount(); i++) if (oracle.isListed(oracle.markets(i))) o.markets[n++] = oracle.markets(i);
        string[] memory tags = _names(o.markets);

        vm.startBroadcast(me);
        o.implied = new AnnumImpliedRate(pools, oracle);
        o.factory = new AnnumSeriesFactory(me, guardian, IMorpho(RH.MORPHO), oracle, o.implied);
        for (uint256 i; i < o.markets.length; i++) o.factory.listMarket(o.markets[i], _tag(tags[i], i));
        o.factory.transferOwnership(timelock);
        vm.stopBroadcast();

        require(o.factory.pendingOwner() == timelock && o.factory.guardian() == guardian, "handover");
        require(o.factory.marketCount() == o.markets.length, "markets");
        vm.writeFile(out, string.concat(_kept(out), "ANNUM_SERIES_FACTORY=", vm.toString(address(o.factory)), "\nANNUM_IMPLIED_RATE=", vm.toString(address(o.implied)), "\n"));
        console2.log("SERIES_FACTORY", address(o.factory));
        console2.log("IMPLIED_RATE", address(o.implied));
    }

    /// @dev A tag the factory accepts: letters, digits and dashes, at most 16.
    function _tag(string memory name, uint256 i) internal pure returns (string memory) {
        bytes memory b = bytes(name);
        bytes memory t = new bytes(b.length);
        uint256 k;
        for (uint256 j; j < b.length && k < 16; j++) {
            bytes1 c = b[j];
            if ((c >= "0" && c <= "9") || (c >= "A" && c <= "Z") || (c >= "a" && c <= "z") || c == "-") t[k++] = c;
        }
        if (k == 0) return string.concat("M", vm.toString(i + 1));
        bytes memory r = new bytes(k);
        for (uint256 j; j < k; j++) r[j] = t[j];
        return string(r);
    }

    /// @dev The address file without lines this script writes.
    function _kept(string memory path) internal view returns (string memory kept) {
        string[] memory lines = vm.split(vm.readFile(path), "\n");
        for (uint256 i; i < lines.length; i++) {
            bytes memory l = bytes(lines[i]);
            if (l.length == 0 || _starts(l, "ANNUM_SERIES_FACTORY=") || _starts(l, "ANNUM_IMPLIED_RATE=")) continue;
            kept = string.concat(kept, lines[i], "\n");
        }
    }

    function _starts(bytes memory l, string memory p) internal pure returns (bool) {
        bytes memory q = bytes(p);
        if (l.length < q.length) return false;
        for (uint256 i; i < q.length; i++) if (l[i] != q[i]) return false;
        return true;
    }
}
