// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title IHookWiring
/// @notice The part of the hook (SPEC 17.3) the collection depends on: the wiring getters checked at
/// deployment. Mint ETH reaches the hook through its payable `receive()`.
interface IHookWiring {
    function TOKEN() external view returns (address);
    function COLLECTION() external view returns (address);
}
