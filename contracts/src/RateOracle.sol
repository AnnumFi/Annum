// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {AnnumAuth} from "./governance/AnnumAuth.sol";
import {MorphoMath} from "./libraries/MorphoMath.sol";
import {IMorpho, IIrm, MarketParams, Market} from "./interfaces/IMorpho.sol";

/// @title RateOracle
/// @notice Morpho's real USDG rates, read from Morpho's own state. For every listed Morpho market it gives:
///         - the borrow index and the supply index now (the price of one Morpho share, interest accrued to this
///           block), which every Annum swap settles against: the floating leg is the change of an index;
///         - the spot rates: what borrowers pay and lenders earn per year at this moment.
///         The timelock lists a market (only one that lends USDG, with a rate model Morpho enabled); the guardian can
///         halt one at once.
contract RateOracle is AnnumAuth {
    uint8 public constant BORROW = 0;
    uint8 public constant SUPPLY = 1;

    IMorpho public immutable morpho;
    address public immutable usdg;

    struct Info {
        bool listed;
        bool halted;
        MarketParams params;
    }

    mapping(bytes32 id => Info) internal _info;
    bytes32[] public markets;

    event Listed(bytes32 indexed id, address collateral, uint256 lltv);
    event Delisted(bytes32 indexed id);
    event Halted(bytes32 indexed id, bool halted);

    error NotUsdg(address loanToken);
    error NotCreated(bytes32 id);
    error BadId(bytes32 id);
    error IrmNotEnabled(address irm);
    error NotListed(bytes32 id);
    error BadSide();

    constructor(address owner_, address guardian_, IMorpho morpho_, address usdg_) AnnumAuth(owner_, guardian_) {
        if (address(morpho_) == address(0) || usdg_ == address(0)) revert ZeroAddress();
        morpho = morpho_;
        usdg = usdg_;
    }

    // ---------- listing ----------

    /// @notice List a Morpho market. Its parameters are read from Morpho and must hash to the id, lend USDG, and use a
    ///         rate model Morpho enabled; the market must exist.
    function list(bytes32 id) external onlyOwner {
        MarketParams memory p = morpho.idToMarketParams(id);
        if (keccak256(abi.encode(p)) != id) revert BadId(id);
        if (p.loanToken != usdg) revert NotUsdg(p.loanToken);
        if (p.irm == address(0) || !morpho.isIrmEnabled(p.irm)) revert IrmNotEnabled(p.irm);
        if (morpho.market(id).lastUpdate == 0) revert NotCreated(id);
        Info storage i = _info[id];
        if (i.params.loanToken == address(0)) markets.push(id);
        i.listed = true;
        i.params = p;
        _onList(id);
        emit Listed(id, p.collateralToken, p.lltv);
    }

    function delist(bytes32 id) external onlyOwner {
        if (!_info[id].listed) revert NotListed(id);
        _info[id].listed = false;
        emit Delisted(id);
    }

    /// @notice The guardian (or the timelock) halts or resumes a market: a halted market takes no new risk.
    function setHalted(bytes32 id, bool halted) external onlyGuardian {
        if (_info[id].params.loanToken == address(0)) revert NotListed(id);
        _info[id].halted = halted;
        emit Halted(id, halted);
    }

    function isListed(bytes32 id) public view returns (bool) {
        return _info[id].listed;
    }

    function params(bytes32 id) public view returns (MarketParams memory) {
        return _info[id].params;
    }

    function marketCount() external view returns (uint256) {
        return markets.length;
    }

    // ---------- the rate, read from Morpho ----------

    /// @notice Morpho's state with interest accrued to this block.
    function marketNow(bytes32 id) public view returns (Market memory) {
        Info storage i = _info[id];
        if (i.params.loanToken == address(0)) revert NotListed(id);
        return MorphoMath.expected(morpho, id, i.params);
    }

    /// @notice Both indices now (1e18 at a market's start; they only grow while interest accrues).
    function indices(bytes32 id) public view returns (uint256 borrowIndex, uint256 supplyIndex) {
        Market memory m = marketNow(id);
        return (MorphoMath.borrowIndex(m), MorphoMath.supplyIndex(m));
    }

    /// @notice One index: BORROW (what a loan pays) or SUPPLY (what a deposit earns).
    function index(bytes32 id, uint8 side) public view returns (uint256) {
        if (side > SUPPLY) revert BadSide();
        (uint256 b, uint256 s) = indices(id);
        return side == BORROW ? b : s;
    }

    /// @notice The rates at this moment, per year in WAD: the borrow rate Morpho's rate model gives at the current
    ///         utilization, and what lenders earn from it after Morpho's fee. Also the utilization, and Morpho's
    ///         borrowed and supplied totals.
    function spot(bytes32 id)
        public
        view
        returns (uint256 borrowApr, uint256 supplyApr, uint256 utilization, uint256 borrowed, uint256 supplied)
    {
        Market memory m = marketNow(id);
        uint256 perSecond = IIrm(_info[id].params.irm).borrowRateView(_info[id].params, m);
        borrowApr = perSecond * MorphoMath.YEAR;
        supplyApr = MorphoMath.supplyRate(perSecond, m) * MorphoMath.YEAR;
        utilization = MorphoMath.utilization(m);
        borrowed = m.totalBorrowAssets;
        supplied = m.totalSupplyAssets;
    }

    function _onList(bytes32 id) internal virtual {}
}
