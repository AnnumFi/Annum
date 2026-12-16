// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @title AnnumPrincipal
/// @notice The Principal token of one series: each unit is one USDG of a Morpho deposit, redeemed in full at maturity.
///         Created by its series in the series' constructor, so the only minter and burner is that series; nobody else
///         can change a balance or a rule. A plain ERC-20 with 6 decimals, like USDG.
contract AnnumPrincipal is ERC20 {
    address public immutable series;

    error NotSeries();

    constructor(string memory name_, string memory symbol_) ERC20(name_, symbol_) {
        series = msg.sender;
    }

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        if (msg.sender != series) revert NotSeries();
        _mint(to, amount);
    }

    /// @notice The series burns a holder's Principal when it is recombined or redeemed; the holder called the series.
    function burn(address from, uint256 amount) external {
        if (msg.sender != series) revert NotSeries();
        _burn(from, amount);
    }
}
