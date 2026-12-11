// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title ICollectionGate
/// @notice The two views of the collection (SPEC 17.1) that the hook depends on.
interface ICollectionGate {
    /// @notice Id of the last minted token (ids are sequential and start at 1).
    function totalMinted() external view returns (uint256);

    /// @notice Unix time at which `tokenId` was minted. Stays readable after the token is burned.
    function mintedAt(uint256 tokenId) external view returns (uint64);
}
