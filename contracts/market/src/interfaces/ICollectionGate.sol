// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title ICollectionGate
/// @notice The one view of the collection (SPEC 17.1) that the hook depends on; it is read in `openPool()` only.
interface ICollectionGate {
    /// @notice Id of the last minted token (ids are sequential and start at 1).
    function totalMinted() external view returns (uint256);
}
