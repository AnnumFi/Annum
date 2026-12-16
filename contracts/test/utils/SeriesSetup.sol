// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {System} from "./System.sol";
import {AnnumSeriesFactory} from "../../src/series/AnnumSeriesFactory.sol";
import {AnnumSeries} from "../../src/series/AnnumSeries.sol";
import {AnnumImpliedRate} from "../../src/series/AnnumImpliedRate.sol";
import {SeriesCalendar} from "../../src/libraries/SeriesCalendar.sol";
import {IMorpho} from "../../src/interfaces/IMorpho.sol";

/// @notice The swap desk of System plus phase one: the implied rate, the series factory with the mock market listed,
///         and the earliest scheduled series created. Alice, Bob and Carol hold USDG and have approved every series.
abstract contract SeriesSetup is System {
    AnnumImpliedRate implied;
    AnnumSeriesFactory factory;
    AnnumSeries series;
    address carol = makeAddr("carol");

    function _setupSeries() internal {
        _setupSystem();
        implied = new AnnumImpliedRate(pools, oracle);
        factory = new AnnumSeriesFactory(owner, guardian, IMorpho(address(morpho)), oracle, implied);
        vm.prank(owner);
        factory.listMarket(mid, "COLL");
        usdg.mint(carol, 10_000_000e6);
        series = _create(factory.nextDue(mid));
    }

    function _create(uint256 maturity) internal returns (AnnumSeries s) {
        s = AnnumSeries(factory.create(mid, maturity));
        address[3] memory who = [alice, bob, carol];
        for (uint256 i; i < 3; i++) {
            vm.prank(who[i]);
            usdg.approve(address(s), type(uint256).max);
        }
    }

    function _split(address who, uint256 amount) internal returns (uint256) {
        return _splitIn(series, who, amount);
    }

    function _splitIn(AnnumSeries s, address who, uint256 amount) internal returns (uint256 m) {
        vm.prank(who);
        m = s.split(amount, who);
    }

    /// @dev Morpho's supply index now, accrued to this block.
    function _morphoIndex() internal view returns (uint256) {
        (, uint256 s) = oracle.indices(mid);
        return s;
    }

    function _toMaturity(AnnumSeries s) internal {
        if (block.timestamp < s.maturity()) _wait(s.maturity() - block.timestamp);
    }
}
