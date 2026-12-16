// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SeriesSetup} from "./utils/SeriesSetup.sol";
import {MockMorpho, MockIrm, MockMorphoOracle, MockToken} from "./mocks/MockMorpho.sol";
import {MarketParams, IMorpho} from "../src/interfaces/IMorpho.sol";
import {RateOracle} from "../src/RateOracle.sol";
import {RatePools} from "../src/RatePools.sol";
import {AnnumSeries} from "../src/series/AnnumSeries.sol";
import {AnnumSeriesFactory} from "../src/series/AnnumSeriesFactory.sol";
import {AnnumImpliedRate} from "../src/series/AnnumImpliedRate.sol";

/// @notice Donations and inflation: nothing a third party sends to the series, or deposits in Morpho on its behalf,
///         changes what anyone is owed or what a new split mints.
contract SeriesDonationTest is SeriesSetup {
    function setUp() public {
        _setupSeries();
    }

    function test_donationsChangeNothing() public {
        // the first split is the moment an inflation attack would aim at: a tiny split, then a large donation
        // a single unit mints nothing and is refused; ten units is the smallest split worth trying
        vm.prank(bob);
        vm.expectRevert(AnnumSeries.ZeroAmount.selector);
        series.split(1, bob);
        uint256 tiny = _split(bob, 10);
        assertLe(tiny, 10);
        uint256 shares = series.totalShares();
        usdg.mint(bob, 5_000_000e6);
        vm.startPrank(bob);
        usdg.transfer(address(series), 1_000_000e6);
        usdg.approve(address(morpho), type(uint256).max);
        morpho.supply(series.params(), 2_000_000e6, 0, address(series), "");
        vm.stopPrank();
        assertEq(series.totalShares(), shares, "the series counts its own shares, never its balance");
        assertGt(morpho.position(mid, address(series)).supplyShares, shares);
        // a victim's split mints the full amount
        uint256 i0 = _morphoIndex();
        uint256 preview = series.previewSplit(1_000_000e6);
        uint256 m = _split(alice, 1_000_000e6);
        assertEq(m, preview);
        assertGe(m, 1_000_000e6 - 2);
        // and recombines for its own value, not a share of the donation
        _wait(1 days);
        uint256 i1 = _morphoIndex();
        vm.prank(alice);
        uint256 got = series.recombine(m, alice);
        assertApproxEqAbs(got, m * i1 / i0, 3, "a day of Morpho interest, not a share of the donation");
        // the donor's tiny position gets nothing extra either
        if (tiny > 0) {
            vm.prank(bob);
            uint256 back = series.recombine(tiny, bob);
            assertLe(back, 10);
        }
    }

    function test_donatingToMorphoDoesNotMoveTheIndex() public {
        _split(alice, 1_000_000e6);
        uint256 before = _morphoIndex();
        usdg.mint(bob, 1_000_000e6);
        vm.prank(bob);
        usdg.transfer(address(morpho), 1_000_000e6);
        assertEq(_morphoIndex(), before, "Morpho counts its supply, not its balance");
    }
}

/// @notice A USDG that calls back into the series whenever it moves, to try every way back in.
contract ReentrantToken is ERC20 {
    AnnumSeries public target;
    uint8 public mode; // 0 off, 1 claim, 2 recombine, 3 split, 4 redeem
    bool internal busy;

    constructor() ERC20("USDG", "USDG") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 a) external {
        _mint(to, a);
    }

    function arm(AnnumSeries t, uint8 m) external {
        (target, mode) = (t, m);
    }

    function _update(address from, address to, uint256 value) internal override {
        super._update(from, to, value);
        if (mode == 0 || busy || address(target) == address(0)) return;
        busy = true;
        if (mode == 1) target.claim(address(this));
        else if (mode == 2) target.recombine(1, address(this));
        else if (mode == 3) target.split(1, address(this));
        else target.redeem(1, address(this));
        busy = false;
    }
}

contract SeriesReentrancyTest is Test {
    ReentrantToken token;
    MockMorpho morpho;
    MockIrm irm;
    RateOracle oracle;
    AnnumSeriesFactory factory;
    AnnumSeries series;
    MarketParams mp;
    bytes32 id;
    address owner = makeAddr("owner");
    address alice = makeAddr("alice");

    function setUp() public {
        vm.warp(1_800_000_000);
        token = new ReentrantToken();
        morpho = new MockMorpho();
        irm = new MockIrm();
        MockMorphoOracle mo = new MockMorphoOracle();
        MockToken coll = new MockToken("COLL", 18);
        morpho.enableIrm(address(irm));
        irm.setRate(uint256(5e16) / 365 days);
        mp = MarketParams(address(token), address(coll), address(mo), address(irm), 0.915e18);
        id = morpho.createMarket(mp);
        token.mint(address(this), 10_000_000e6);
        token.approve(address(morpho), type(uint256).max);
        morpho.supply(mp, 10_000_000e6, 0, address(this), "");
        morpho.borrow(mp, 5_000_000e6, address(this), address(this));
        oracle = new RateOracle(owner, owner, IMorpho(address(morpho)), address(token));
        vm.prank(owner);
        oracle.list(id);
        RatePools pools = new RatePools(owner, owner, IERC20(address(token)), oracle);
        factory = new AnnumSeriesFactory(owner, owner, IMorpho(address(morpho)), oracle, new AnnumImpliedRate(pools, oracle));
        vm.prank(owner);
        factory.listMarket(id, "RE");
        series = AnnumSeries(factory.create(id, factory.nextDue(id)));
        token.mint(alice, 2_000_000e6);
        vm.prank(alice);
        token.approve(address(series), type(uint256).max);
        vm.prank(alice);
        series.split(1_000_000e6, alice);
        vm.warp(block.timestamp + 3 days);
    }

    function test_noWayBackInDuringASplit() public {
        for (uint8 m = 1; m <= 4; m++) {
            token.arm(series, m);
            vm.prank(alice);
            vm.expectRevert(AnnumSeries.Reentered.selector);
            series.split(1_000e6, alice);
        }
    }

    function test_noWayBackInWhilePayingOut() public {
        for (uint8 m = 1; m <= 4; m++) {
            token.arm(series, m);
            vm.prank(alice);
            vm.expectRevert(AnnumSeries.Reentered.selector);
            series.claim(alice);
            vm.prank(alice);
            vm.expectRevert(AnnumSeries.Reentered.selector);
            series.recombine(1_000e6, alice);
        }
        vm.warp(series.maturity());
        token.arm(series, 1);
        vm.prank(alice);
        vm.expectRevert(AnnumSeries.Reentered.selector);
        series.redeem(1_000e6, alice);
        // disarmed, everything works
        token.arm(series, 0);
        vm.prank(alice);
        assertGt(series.redeem(1_000e6, alice), 0);
    }
}
