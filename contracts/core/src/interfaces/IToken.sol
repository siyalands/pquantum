// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title IToken
/// @notice The part of the ERC-20 the collection depends on (SPEC 17.2).
interface IToken {
    function mint(address to, uint256 amount) external; // only COLLECTION
    function burn(uint256 amount) external;
    function COLLECTION() external view returns (address);
    function HOOK() external view returns (address);
    function GENESIS_SUPPLY() external view returns (uint256);

    error NotCollection();
    error BadDeployment();
}
