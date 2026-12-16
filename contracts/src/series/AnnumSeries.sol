// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {MorphoMath} from "../libraries/MorphoMath.sol";
import {IMorpho, IIrm, MarketParams, Market} from "../interfaces/IMorpho.sol";
import {AnnumPrincipal} from "./AnnumPrincipal.sol";

interface ISeriesPause {
    function isPaused(bytes32 market) external view returns (bool);
}

/// @title AnnumSeries
/// @notice One maturity of Principal and Yield on one Morpho USDG market. This contract is the Yield token (ERC-20, 6
///         decimals); it creates its Principal token and is the only one that can mint or burn it.
///
///         Split. USDG goes into the Morpho market as a supply position held by this contract, and the depositor gets
///         equal amounts of Principal and Yield: as many as the USDG that Morpho's shares are worth at that moment
///         (rounded down, so never more than went in).
///
///         Principal. One unit is one USDG at maturity. The series keeps, for every unit of Principal, the Morpho
///         shares that are worth one USDG at the maturity index, so at maturity Principal redeems for its face value,
///         to a unit or two of rounding. Shares left with Principal after maturity keep earning in Morpho, so interest
///         after maturity belongs to the Principal holders who have not redeemed yet.
///
///         Yield. Collects all of Morpho's floating interest on its amount, from the split to maturity, claimable at
///         any time as USDG. Interest is counted in Morpho shares: a holder at index u is owed
///             yield * (1 / u - 1 / I) * 1e24 shares
///         by index I. Summed over every holder and every moment this telescopes to exactly the shares that the
///         Principal reserve releases as the index grows, so Principal and Yield are always backed by the shares held.
///         Interest is settled into the holder's account on every change of a Yield balance (split, transfer,
///         recombine), so a transfer moves only future interest and never what was already earned.
///
///         The index. Morpho's supply index (the price of one supply share, interest accrued to this block, the same
///         index every Annum swap settles on). The series uses its highest value so far, so the rounding of a Morpho
///         repay (which can take one unit off the index) never pays interest twice. If Morpho writes off bad debt and
///         the index falls for real, Principal redeems the shares it is owed, which are then worth less: the loss is the
///         depositor's, as it would be in Morpho directly. New splits stop until the index is back.
///
///         Maturity. The index at maturity is fixed by the first action at or after maturity (the keeper calls
///         `checkpoint` within a minute). If nothing touched the series for a while before, the index at the maturity
///         second is placed on the straight line between the last index the series saw and the index now, so the time
///         after maturity is split fairly between Yield and Principal however late the first action comes.
///
///         Recombine: equal Principal and Yield back into USDG at any time, with the caller's interest. Redeem: from
///         maturity, Principal alone straight to USDG. Both withdraw from Morpho, so they need the market to have
///         unborrowed USDG at that moment; until then they wait, and both sides keep earning.
///
///         The guardian can pause new splits on a market (through the factory). Recombine, redeem, claim and transfers
///         never stop. Every amount is counted in this contract, never read from a balance, so a donation of USDG or of
///         Morpho shares to this contract changes nothing.
contract AnnumSeries is ERC20 {
    using SafeERC20 for IERC20;

    uint256 internal constant SCALE = MorphoMath.INDEX_SCALE;

    ISeriesPause public immutable factory;
    IMorpho public immutable morpho;
    IERC20 public immutable usdg;
    AnnumPrincipal public immutable principal;
    bytes32 public immutable market;
    uint256 public immutable maturity;
    /// @notice When the series was created.
    uint256 public immutable createdAt;
    address internal immutable _collateral;
    address internal immutable _oracle;
    address internal immutable _irm;
    uint256 internal immutable _lltv;

    /// @notice Morpho supply shares this series accounts for: every Principal reserve and every unclaimed interest.
    uint256 public totalShares;
    /// @notice The highest supply index the series has seen (1e18 near a market's start).
    uint256 public peakIndex;
    /// @notice The supply index at maturity; zero until it is fixed.
    uint256 public maturityIndex;
    /// @notice The last index the series saw and when, for the maturity index of a series nobody touched on time.
    uint256 public lastIndex;
    uint256 public lastTime;
    /// @notice Each Yield holder's index at their last settlement.
    mapping(address => uint256) public userIndex;
    /// @notice Interest settled to each holder and not claimed yet, in Morpho shares.
    mapping(address => uint256) public owedShares;
    /// @notice The sum of `owedShares`.
    uint256 public totalOwedShares;

    uint256 private _locked = 1;

    event Split(address indexed account, address indexed to, uint256 assets, uint256 shares, uint256 minted);
    event Recombined(address indexed account, address indexed to, uint256 amount, uint256 shares, uint256 assets);
    event Redeemed(address indexed account, address indexed to, uint256 amount, uint256 shares, uint256 assets);
    event InterestClaimed(address indexed account, address indexed to, uint256 shares, uint256 assets);
    event Matured(uint256 index, uint256 at);

    error Reentered();
    error ZeroAmount();
    error Expired();
    error NotMatured();
    error Paused();
    error LossOutstanding(uint256 index, uint256 peak);

    modifier nonReentrant() {
        if (_locked != 1) revert Reentered();
        _locked = 2;
        _;
        _locked = 1;
    }

    struct Summary {
        bytes32 market;
        uint256 maturity;
        address principal;
        address yieldToken;
        bool matured;
        bool paused;
        uint256 principalSupply;
        uint256 yieldSupply;
        uint256 totalShares;
        /// what `totalShares` are worth in USDG now
        uint256 totalAssets;
        /// shares kept for Principal at the effective index
        uint256 reserveShares;
        uint256 index;
        uint256 maturityIndex;
        /// Morpho's supply index now, before the series' high-water mark
        uint256 morphoIndex;
    }

    struct Holding {
        uint256 principal;
        uint256 yield;
        /// unclaimed interest, in Morpho shares and in USDG now
        uint256 claimableShares;
        uint256 claimableAssets;
        /// what redeeming all of the Principal would pay now (before maturity: what it will pay at the index now)
        uint256 principalAssets;
    }

    constructor(
        ISeriesPause factory_,
        IMorpho morpho_,
        bytes32 market_,
        MarketParams memory p,
        uint256 maturity_,
        string memory yieldName,
        string memory yieldSymbol,
        string memory principalName,
        string memory principalSymbol
    ) ERC20(yieldName, yieldSymbol) {
        factory = factory_;
        morpho = morpho_;
        usdg = IERC20(p.loanToken);
        market = market_;
        maturity = maturity_;
        createdAt = block.timestamp;
        (_collateral, _oracle, _irm, _lltv) = (p.collateralToken, p.oracle, p.irm, p.lltv);
        principal = new AnnumPrincipal(principalName, principalSymbol);
        IERC20(p.loanToken).forceApprove(address(morpho_), type(uint256).max);
        uint256 i = _morphoIndex();
        (peakIndex, lastIndex, lastTime) = (i, i, block.timestamp);
    }

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function params() public view returns (MarketParams memory) {
        return MarketParams(address(usdg), _collateral, _oracle, _irm, _lltv);
    }

    // ---------- the index ----------

    /// @dev Morpho's supply index now, interest accrued to this block. If the rate model does not answer, the index as
    ///      Morpho last stored it (no interest counted for the time since), so a transfer, a claim or a recombine never
    ///      waits on the rate model; the high-water mark keeps that from ever counting interest twice.
    function _morphoIndex() internal view returns (uint256) {
        Market memory m = morpho.market(market);
        MarketParams memory p = params();
        uint256 rate;
        if (block.timestamp != m.lastUpdate && m.totalBorrowAssets != 0) {
            try IIrm(p.irm).borrowRateView(p, m) returns (uint256 r) {
                rate = r;
            } catch {
                return MorphoMath.supplyIndex(m);
            }
        }
        return MorphoMath.supplyIndex(MorphoMath.accrue(m, p, rate));
    }

    /// @dev The maturity index from the last index seen and the index now: the point on the line between them at the
    ///      maturity second.
    function _maturityIndexFrom(uint256 peakNow) internal view returns (uint256) {
        if (lastTime >= maturity || block.timestamp <= lastTime) return lastIndex;
        return lastIndex + Math.mulDiv(peakNow - lastIndex, maturity - lastTime, block.timestamp - lastTime);
    }

    /// @notice The index the series counts with now: its high-water mark of Morpho's supply index, and from maturity
    ///         the maturity index. A view; `checkpoint` writes it.
    function indexNow() public view returns (uint256) {
        if (maturityIndex != 0) return maturityIndex;
        if (lastTime == block.timestamp) return lastIndex;
        uint256 i = _morphoIndex();
        uint256 peak = i > peakIndex ? i : peakIndex;
        return block.timestamp >= maturity ? _maturityIndexFrom(peak) : peak;
    }

    /// @notice Records the index (and fixes the maturity index once maturity has come). Anyone may call it; every
    ///         action calls it first. Returns the index the series counts with now.
    function checkpoint() public returns (uint256) {
        if (maturityIndex != 0) return maturityIndex;
        if (lastTime == block.timestamp) return lastIndex;
        uint256 i = _morphoIndex();
        uint256 peak = i > peakIndex ? i : peakIndex;
        if (block.timestamp >= maturity) {
            uint256 m = _maturityIndexFrom(peak);
            maturityIndex = m;
            peakIndex = peak;
            emit Matured(m, block.timestamp);
            return m;
        }
        (peakIndex, lastIndex, lastTime) = (peak, peak, block.timestamp);
        return peak;
    }

    // ---------- interest ----------

    function _pending(address a, uint256 idx) internal view returns (uint256) {
        uint256 u = userIndex[a];
        if (u == 0 || idx <= u) return 0;
        return Math.mulDiv(balanceOf(a), (idx - u) * SCALE, u * idx);
    }

    function _settle(address a, uint256 idx) internal {
        uint256 s = _pending(a, idx);
        if (s > 0) {
            owedShares[a] += s;
            totalOwedShares += s;
        }
        userIndex[a] = idx;
    }

    /// @dev Every change of a Yield balance settles both sides first, at the index now.
    function _update(address from, address to, uint256 value) internal override {
        uint256 idx = checkpoint();
        if (from != address(0)) _settle(from, idx);
        if (to != address(0) && to != from) _settle(to, idx);
        super._update(from, to, value);
    }

    // ---------- actions ----------

    /// @notice Deposit `assets` USDG into the Morpho market and receive equal Principal and Yield, sent to `to`.
    function split(uint256 assets, address to) external nonReentrant returns (uint256 minted) {
        if (assets == 0) revert ZeroAmount();
        if (block.timestamp >= maturity) revert Expired();
        if (factory.isPaused(market)) revert Paused();
        usdg.safeTransferFrom(msg.sender, address(this), assets);
        (, uint256 shares) = morpho.supply(params(), assets, 0, address(this), "");
        // Morpho accrued inside supply, so its stored state is the state now
        uint256 real = MorphoMath.supplyIndex(morpho.market(market));
        uint256 idx = checkpoint();
        if (real + real / 1e9 < idx) revert LossOutstanding(real, idx);
        minted = Math.mulDiv(shares, real < idx ? real : idx, SCALE);
        if (minted > assets) minted = assets;
        if (minted == 0) revert ZeroAmount();
        totalShares += shares;
        _mint(to, minted);
        principal.mint(to, minted);
        emit Split(msg.sender, to, assets, shares, minted);
    }

    /// @notice Burn `amount` of Principal and of Yield, and receive their USDG and all the caller's unclaimed interest.
    function recombine(uint256 amount, address to) external nonReentrant returns (uint256 assets) {
        if (amount == 0) revert ZeroAmount();
        uint256 idx = checkpoint();
        _burn(msg.sender, amount); // settles the caller's interest first
        principal.burn(msg.sender, amount);
        uint256 shares = Math.mulDiv(amount, SCALE, idx) + _takeOwed(msg.sender);
        assets = _withdraw(shares, to);
        emit Recombined(msg.sender, to, amount, shares, assets);
    }

    /// @notice From maturity: burn `amount` of Principal and receive its USDG.
    function redeem(uint256 amount, address to) external nonReentrant returns (uint256 assets) {
        if (amount == 0) revert ZeroAmount();
        if (block.timestamp < maturity) revert NotMatured();
        uint256 idx = checkpoint();
        principal.burn(msg.sender, amount);
        uint256 shares = Math.mulDiv(amount, SCALE, idx);
        assets = _withdraw(shares, to);
        emit Redeemed(msg.sender, to, amount, shares, assets);
    }

    /// @notice Claim every unit of interest the caller's Yield has collected, as USDG.
    function claim(address to) external nonReentrant returns (uint256 assets) {
        _settle(msg.sender, checkpoint());
        uint256 shares = _takeOwed(msg.sender);
        if (shares == 0) return 0;
        assets = _withdraw(shares, to);
        emit InterestClaimed(msg.sender, to, shares, assets);
    }

    function _takeOwed(address a) internal returns (uint256 s) {
        s = owedShares[a];
        if (s > 0) {
            owedShares[a] = 0;
            totalOwedShares -= s;
        }
    }

    function _withdraw(uint256 shares, address to) internal returns (uint256 assets) {
        if (shares == 0) return 0;
        totalShares -= shares;
        (assets,) = morpho.withdraw(params(), 0, shares, address(this), to);
    }

    // ---------- views ----------

    /// @notice What `shares` of this market's supply are worth now, rounded down as Morpho pays.
    function sharesToAssets(uint256 shares) public view returns (uint256) {
        Market memory m = MorphoMath.expected(morpho, market, params());
        return MorphoMath.toAssetsDown(shares, m.totalSupplyAssets, m.totalSupplyShares);
    }

    /// @notice Shares kept for every unit of Principal at the index the series counts with now, rounded up.
    function reserveShares() public view returns (uint256) {
        return Math.mulDiv(principal.totalSupply(), SCALE, indexNow(), Math.Rounding.Ceil);
    }

    /// @notice Unclaimed interest of `a`, in Morpho shares.
    function claimableShares(address a) public view returns (uint256) {
        return owedShares[a] + _pending(a, indexNow());
    }

    /// @notice Principal and Yield minted for a split of `assets` now (Morpho's rounding as in `supply`).
    function previewSplit(uint256 assets) external view returns (uint256 minted) {
        if (block.timestamp >= maturity || factory.isPaused(market)) return 0;
        Market memory m = MorphoMath.expected(morpho, market, params());
        uint256 shares = MorphoMath.toSharesDown(assets, m.totalSupplyAssets, m.totalSupplyShares);
        m.totalSupplyAssets += uint128(assets);
        m.totalSupplyShares += uint128(shares);
        uint256 real = MorphoMath.supplyIndex(m);
        uint256 idx = indexNow();
        if (real + real / 1e9 < idx) return 0;
        minted = Math.mulDiv(shares, real < idx ? real : idx, SCALE);
        if (minted > assets) minted = assets;
    }

    /// @notice USDG for recombining `amount` now, without `a`'s interest (add `claimableAssets`).
    function previewRecombine(uint256 amount) public view returns (uint256) {
        return sharesToAssets(Math.mulDiv(amount, SCALE, indexNow()));
    }

    /// @notice USDG for redeeming `amount` of Principal now (zero before maturity).
    function previewRedeem(uint256 amount) external view returns (uint256) {
        return block.timestamp < maturity ? 0 : previewRecombine(amount);
    }

    function holding(address a) external view returns (Holding memory h) {
        h.principal = principal.balanceOf(a);
        h.yield = balanceOf(a);
        h.claimableShares = claimableShares(a);
        h.claimableAssets = sharesToAssets(h.claimableShares);
        h.principalAssets = previewRecombine(h.principal);
    }

    function summary() external view returns (Summary memory s) {
        s.market = market;
        s.maturity = maturity;
        s.principal = address(principal);
        s.yieldToken = address(this);
        s.matured = block.timestamp >= maturity;
        s.paused = factory.isPaused(market);
        s.principalSupply = principal.totalSupply();
        s.yieldSupply = totalSupply();
        s.totalShares = totalShares;
        s.totalAssets = sharesToAssets(totalShares);
        s.index = indexNow();
        s.reserveShares = Math.mulDiv(s.principalSupply, SCALE, s.index, Math.Rounding.Ceil);
        s.maturityIndex = maturityIndex;
        s.morphoIndex = _morphoIndex();
    }
}
